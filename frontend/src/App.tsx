import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "./api";
import type { ChatMessage, Thread, ToolUse } from "./types";
import Sidebar from "./components/Sidebar";
import ChatView from "./components/ChatView";
import MemoryPanel from "./components/MemoryPanel";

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

export default function App() {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [activeId, setActiveId] = useState<string>(newId);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [docName, setDocName] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const loadSeq = useRef(0); // ignore replies for a thread we already left

  const refreshThreads = useCallback(() => {
    api
      .listThreads()
      .then(setThreads)
      .catch(() => setNotice("Could not reach the server. Is the API running?"));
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
    setDocName(null);
    setNotice(null);
    setSidebarOpen(false);
  }, [stopStream]);

  const openThread = useCallback(
    (id: string) => {
      stopStream();
      const seq = ++loadSeq.current;
      setActiveId(id);
      setMessages([]);
      setDocName(null);
      setNotice(null);
      setSidebarOpen(false);
      api
        .getMessages(id)
        .then((r) => {
          if (seq !== loadSeq.current) return;
          setMessages(r.messages);
          setDocName(r.document);
        })
        .catch((e: Error) => {
          if (seq === loadSeq.current) setNotice(e.message);
        });
    },
    [stopStream],
  );

  const removeThread = useCallback(
    async (id: string) => {
      if (!window.confirm("Delete this conversation?")) return;
      try {
        await api.deleteThread(id);
        if (id === activeId) startNewChat();
        refreshThreads();
      } catch (e) {
        setNotice((e as Error).message);
      }
    },
    [activeId, startNewChat, refreshThreads],
  );

  const send = useCallback(
    async (text: string) => {
      if (sending) return;
      const threadId = activeId;
      const stamp = Date.now();
      const botId = `a-${stamp}`;
      setMessages((m) => [
        ...m,
        { id: `u-${stamp}`, role: "user", content: text },
        { id: botId, role: "assistant", content: "", tools: [], streaming: true },
      ]);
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
    [activeId, sending, refreshThreads],
  );

  const attach = useCallback(
    async (file: File) => {
      setUploading(true);
      setNotice(null);
      try {
        const r = await api.uploadDocument(activeId, file);
        setDocName(r.name);
      } catch (e) {
        setNotice((e as Error).message);
      } finally {
        setUploading(false);
      }
    },
    [activeId],
  );

  const detach = useCallback(async () => {
    try {
      await api.removeDocument(activeId);
      setDocName(null);
    } catch (e) {
      setNotice((e as Error).message);
    }
  }, [activeId]);

  const title = threads.find((t) => t.id === activeId)?.title ?? "New chat";

  return (
    <div className="app">
      <Sidebar
        threads={threads}
        activeId={activeId}
        open={sidebarOpen}
        onSelect={openThread}
        onNew={startNewChat}
        onDelete={removeThread}
        onOpenMemory={() => {
          setMemoryOpen(true);
          setSidebarOpen(false);
        }}
        onClose={() => setSidebarOpen(false)}
      />
      <ChatView
        title={title}
        messages={messages}
        docName={docName}
        sending={sending}
        uploading={uploading}
        notice={notice}
        onDismissNotice={() => setNotice(null)}
        onSend={send}
        onStop={stopStream}
        onAttach={attach}
        onDetach={detach}
        onMenu={() => setSidebarOpen(true)}
      />
      {memoryOpen && <MemoryPanel onClose={() => setMemoryOpen(false)} />}
    </div>
  );
}
