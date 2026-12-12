import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "./api";
import type { ChatMessage, Doc, Thread, ToolUse, Upload } from "./types";
import Sidebar from "./components/Sidebar";
import ChatView from "./components/ChatView";
import MemoryPanel from "./components/MemoryPanel";
import ConfirmDialog from "./components/ConfirmDialog";

const MAX_PDF_BYTES = 10 * 1024 * 1024; // the server enforces the same limit
const COLLAPSE_KEY = "agentic-chatbot-sidebar-collapsed";

/** Thread ids are made in the browser; the server creates the thread on first message. */
function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

function markDone(tools: ToolUse[], name: string): ToolUse[] {
  const i = tools.findIndex((t) => t.name === name && !t.done);
  return i === -1 ? tools : tools.map((t, j) => (j === i ? { ...t, done: true } : t));
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _, ...rest } = record;
  return rest;
}

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

export default function App() {
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [activeId, setActiveId] = useState<string>(newId);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [load, setLoad] = useState<"ready" | "loading" | "failed">("ready");
  const [sending, setSending] = useState(false);
  // uploads and drafts belong to a conversation, not to whatever is on screen
  const [uploads, setUploads] = useState<Record<string, Upload>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [deleting, setDeleting] = useState<Thread | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const uploadAborts = useRef(new Map<string, () => void>());
  const docSizes = useRef(new Map<string, number>());
  const loadSeq = useRef(0); // ignore replies for a thread we already left
  const activeRef = useRef(activeId);
  activeRef.current = activeId;

  const showToast = useCallback((text: string) => setToast({ id: Date.now(), text }), []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0");
    } catch {
      /* storage blocked: the choice lasts for this tab */
    }
  }, [collapsed]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSidebarOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sidebarOpen]);

  const refreshThreads = useCallback(() => {
    api
      .listThreads()
      .then(setThreads)
      .catch(() => {
        setThreads((t) => t ?? []);
        setNotice("Could not reach the server. Is the API running?");
      });
  }, []);

  useEffect(() => {
    refreshThreads();
  }, [refreshThreads]);

  const stopStream = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSending(false);
  }, []);

  const startNewChat = useCallback(() => {
    stopStream();
    loadSeq.current++;
    setActiveId(newId());
    setMessages([]);
    setDoc(null);
    setLoad("ready");
    setNotice(null);
    setSidebarOpen(false);
    setMemoryOpen(false);
  }, [stopStream]);

  const loadThread = useCallback((id: string) => {
    const seq = ++loadSeq.current;
    setActiveId(id);
    setMessages([]);
    setDoc(null);
    setLoad("loading");
    setNotice(null);
    api
      .getMessages(id)
      .then((r) => {
        if (seq !== loadSeq.current) return;
        setMessages(r.messages);
        setDoc(r.document ? { name: r.document, size: docSizes.current.get(id) } : null);
        setLoad("ready");
      })
      .catch((e: Error) => {
        if (seq !== loadSeq.current) return;
        setLoad("failed");
        setNotice(e.message);
      });
  }, []);

  const openThread = useCallback(
    (id: string) => {
      setMemoryOpen(false);
      setSidebarOpen(false);
      // already showing it (e.g. coming back from memory): keep the live messages
      if (id === activeId && load !== "failed") return;
      stopStream();
      loadThread(id);
    },
    [activeId, load, stopStream, loadThread],
  );

  const removeThread = useCallback(
    async (id: string) => {
      setDeleting(null);
      try {
        await api.deleteThread(id);
        uploadAborts.current.get(id)?.();
        setUploads((u) => without(u, id));
        setDrafts((d) => without(d, id));
        if (id === activeRef.current) startNewChat();
        refreshThreads();
        showToast("Conversation deleted");
      } catch (e) {
        setNotice((e as Error).message);
      }
    },
    [startNewChat, refreshThreads, showToast],
  );

  const upload = uploads[activeId];
  const uploading = upload !== undefined && upload.phase !== "failed";
  const blocked = uploading || load !== "ready";

  const send = useCallback(
    async (text: string) => {
      if (sending || blocked) return;
      const threadId = activeId;
      const stamp = Date.now();
      const botId = `a-${stamp}`;
      setMessages((m) => [
        ...m,
        { id: `u-${stamp}`, role: "user", content: text },
        { id: botId, role: "assistant", content: "", tools: [], streaming: true },
      ]);
      setDrafts((d) => without(d, threadId));
      setSending(true);
      setNotice(null);

      const controller = new AbortController();
      abortRef.current = controller;
      const patchBot = (fn: (m: ChatMessage) => ChatMessage) =>
        setMessages((ms) => ms.map((m) => (m.id === botId ? fn(m) : m)));

      try {
        await api.streamChat(
          threadId,
          text,
          (ev) => {
            switch (ev.type) {
              case "start":
                refreshThreads(); // the new chat now exists on the server
                break;
              case "token":
                patchBot((m) => ({ ...m, content: m.content + ev.text }));
                break;
              case "tool_start":
                patchBot((m) => ({
                  ...m,
                  tools: [...(m.tools ?? []), { name: ev.name, done: false }],
                }));
                break;
              case "tool_end":
                patchBot((m) => ({ ...m, tools: markDone(m.tools ?? [], ev.name) }));
                break;
              case "error":
                patchBot((m) => ({ ...m, error: ev.message }));
                break;
              case "done":
                break;
            }
          },
          controller.signal,
        );
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          patchBot((m) => ({ ...m, error: (err as Error).message || "Network error." }));
        }
      } finally {
        patchBot((m) => ({
          ...m,
          streaming: false,
          tools: (m.tools ?? []).map((t) => ({ ...t, done: true })),
        }));
        if (abortRef.current === controller) {
          abortRef.current = null;
          setSending(false);
        }
        refreshThreads();
      }
    },
    [activeId, sending, blocked, refreshThreads],
  );

  const attach = useCallback(
    async (file: File) => {
      const threadId = activeRef.current;
      if (uploadAborts.current.has(threadId)) return; // one at a time per chat
      const put = (u: Upload) => setUploads((all) => ({ ...all, [threadId]: u }));

      const problem = !file.name.toLowerCase().endsWith(".pdf")
        ? "Only PDF files are supported."
        : file.size > MAX_PDF_BYTES
          ? "PDF is too large (limit 10 MB)."
          : null;
      if (problem) {
        put({ file, phase: "failed", progress: 0, error: problem });
        return;
      }

      put({ file, phase: "uploading", progress: 0 });
      const request = api.uploadDocument(threadId, file, (progress) => {
        if (!uploadAborts.current.has(threadId)) return; // cancelled or finished
        put({ file, phase: progress < 1 ? "uploading" : "processing", progress });
      });
      uploadAborts.current.set(threadId, request.abort);

      try {
        const r = await request.done;
        uploadAborts.current.delete(threadId);
        docSizes.current.set(threadId, file.size);
        setUploads((all) => without(all, threadId));
        if (activeRef.current === threadId) setDoc({ name: r.name, size: file.size });
        showToast(`${r.name} is ready`);
      } catch (e) {
        uploadAborts.current.delete(threadId);
        if ((e as Error).name === "AbortError") {
          setUploads((all) => without(all, threadId));
        } else {
          put({
            file,
            phase: "failed",
            progress: 0,
            error: (e as Error).message,
            canRetry: true,
          });
        }
      }
    },
    [showToast],
  );

  const cancelUpload = useCallback(() => {
    uploadAborts.current.get(activeRef.current)?.();
  }, []);

  const dismissUpload = useCallback(() => {
    setUploads((all) => without(all, activeRef.current));
  }, []);

  const detach = useCallback(async () => {
    const threadId = activeRef.current;
    setDoc((d) => d && { ...d, removing: true });
    try {
      await api.removeDocument(threadId);
      docSizes.current.delete(threadId);
      if (activeRef.current === threadId) setDoc(null);
      showToast("PDF removed");
    } catch (e) {
      setDoc((d) => d && { ...d, removing: false });
      setNotice((e as Error).message);
    }
  }, [showToast]);

  const setDraft = useCallback((text: string) => {
    setDrafts((d) => ({ ...d, [activeRef.current]: text }));
  }, []);

  const title = threads?.find((t) => t.id === activeId)?.title ?? null;
  const closeMemory = useCallback(() => setMemoryOpen(false), []);
  const openSidebar = useCallback(() => setSidebarOpen(true), []);
  const expandSidebar = useCallback(() => setCollapsed(false), []);

  return (
    <div className={`app${collapsed ? " collapsed" : ""}`}>
      <Sidebar
        threads={threads}
        activeId={activeId}
        memoryOpen={memoryOpen}
        open={sidebarOpen}
        onSelect={openThread}
        onNew={startNewChat}
        onDelete={setDeleting}
        onOpenMemory={() => {
          setMemoryOpen(true);
          setSidebarOpen(false);
        }}
        onCollapse={() => setCollapsed(true)}
        onClose={() => setSidebarOpen(false)}
      />
      <ChatView
        hidden={memoryOpen}
        threadId={activeId}
        title={title}
        load={load}
        onReload={() => loadThread(activeId)}
        messages={messages}
        doc={doc}
        upload={upload}
        draft={drafts[activeId] ?? ""}
        onDraft={setDraft}
        sending={sending}
        blocked={blocked}
        notice={notice}
        onDismissNotice={() => setNotice(null)}
        onSend={send}
        onStop={stopStream}
        onAttach={attach}
        onDetach={detach}
        onCancelUpload={cancelUpload}
        onDismissUpload={dismissUpload}
        onMenu={openSidebar}
        onExpand={expandSidebar}
      />
      {memoryOpen && (
        <MemoryPanel
          onClose={closeMemory}
          onMenu={openSidebar}
          onExpand={expandSidebar}
          onToast={showToast}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete conversation?"
          body={`"${deleting.title}" and its attached PDF will be permanently deleted.`}
          confirmLabel="Delete"
          onConfirm={() => removeThread(deleting.id)}
          onCancel={() => setDeleting(null)}
        />
      )}
      <div className="toast-region" role="status" aria-live="polite">
        {toast && (
          <div key={toast.id} className="toast">
            {toast.text}
          </div>
        )}
      </div>
    </div>
  );
}
