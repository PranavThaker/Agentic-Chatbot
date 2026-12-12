import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { DragEvent } from "react";
import type { ChatMessage } from "../types";
import MessageBubble from "./MessageBubble";
import Composer, { type ComposerProps } from "./Composer";
import NavToggle from "./NavToggle";
import { CloseIcon, DownIcon } from "./icons";

const SUGGESTIONS = [
  { label: "Maths", text: "What is 18% of 2,450?" },
  { label: "Date", text: "What day is it today?" },
  { label: "Weather", text: "What's the weather in Ahmedabad?" },
  { label: "Memory", text: "Remember that I prefer short answers" },
];

const small = window.matchMedia("(max-width: 800px)");
const useSmallScreen = () =>
  useSyncExternalStore(
    (onChange) => {
      small.addEventListener("change", onChange);
      return () => small.removeEventListener("change", onChange);
    },
    () => small.matches,
  );

const hasFiles = (e: DragEvent | globalThis.DragEvent) =>
  e.dataTransfer?.types.includes("Files") ?? false;

interface Props extends ComposerProps {
  /** True while another page is shown; the chat stays mounted. */
  hidden: boolean;
  threadId: string;
  /** Title of the saved conversation, or null for a new chat. */
  title: string | null;
  load: "ready" | "loading" | "failed";
  onReload: () => void;
  messages: ChatMessage[];
  notice: string | null;
  onDismissNotice: () => void;
  onMenu: () => void;
  onExpand: () => void;
}

export default function ChatView({
  hidden,
  threadId,
  title,
  load,
  onReload,
  messages,
  notice,
  onDismissNotice,
  onMenu,
  onExpand,
  ...composer
}: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  const [dragging, setDragging] = useState(false);
  const smallScreen = useSmallScreen();
  const empty = load === "ready" && messages.length === 0;
  // on phones the composer always stays at the bottom, within thumb reach
  const heroComposer = empty && !smallScreen;
  const canDrop = !composer.sending && load === "ready";

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setAtBottom(stickToBottom.current);
  };

  // follow the reply as it streams, unless the user scrolled up to read
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, hidden]);

  // a freshly opened chat starts at the bottom
  useLayoutEffect(() => {
    stickToBottom.current = true;
    setAtBottom(true);
  }, [threadId]);

  // sending always brings the new message into view
  const count = messages.length;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && composer.sending) {
      stickToBottom.current = true;
      el.scrollTop = el.scrollHeight;
    }
  }, [count, composer.sending]);

  // a file dropped outside the chat must not navigate the browser away
  useEffect(() => {
    const stop = (e: globalThis.DragEvent) => hasFiles(e) && e.preventDefault();
    const end = (e: globalThis.DragEvent) => {
      stop(e);
      setDragging(false);
    };
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", end);
    window.addEventListener("dragend", end);
    return () => {
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", end);
      window.removeEventListener("dragend", end);
    };
  }, []);

  const jumpToLatest = () => {
    const el = scroller.current;
    el?.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  return (
    <main
      className="chat"
      hidden={hidden}
      onDragEnter={(e) => canDrop && hasFiles(e) && setDragging(true)}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer.files[0];
        if (file && canDrop) composer.onAttach(file);
      }}
    >
      <header className="bar">
        <NavToggle onMenu={onMenu} onExpand={onExpand} />
        {title === null ? (
          <h1 className="crumb label">
            {empty ? "Workspace / New conversation" : "Conversation"}
          </h1>
        ) : (
          <h1 className="chat-title" title={title}>{title}</h1>
        )}
      </header>

      {notice && (
        <div className="notice" role="alert">
          <span>{notice}</span>
          <button className="icon-btn" onClick={onDismissNotice} aria-label="Dismiss">
            <CloseIcon size={14} />
          </button>
        </div>
      )}

      <div className="stage">
        <div className="messages" ref={scroller} onScroll={onScroll}>
          {load === "loading" && (
            <div aria-label="Loading conversation">
              {[0, 1].map((i) => (
                <div key={i} className="row">
                  <div className="row-inner">
                    <span className="skeleton short" />
                    <div>
                      <span className="skeleton" />
                      <span className="skeleton mid" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {load === "failed" && (
            <div className="load-failed">
              <p>This conversation could not be loaded.</p>
              <button className="btn btn-outline" onClick={onReload}>
                Try again
              </button>
            </div>
          )}

          {empty && (
            <div className="empty column">
              <div className="intro">
                <h2>What would you like to work on?</h2>
                <p>
                  Search the web, do maths, check the weather and stock prices, save things to
                  memory, or ask about a PDF you attach.
                </p>
              </div>
              {heroComposer && <Composer variant="hero" {...composer} />}
              <div className="suggestions">
                {SUGGESTIONS.map((s, i) => (
                  <button
                    key={s.text}
                    className="suggestion"
                    onClick={() => composer.onSend(s.text)}
                    disabled={composer.sending || composer.blocked}
                  >
                    <span className="label muted">{`0${i + 1} / ${s.label}`}</span>
                    <span>{s.text}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {load === "ready" && !empty && (
            <div key={threadId} className="stream">
              {messages.map((m) => (
                <MessageBubble key={m.id} message={m} />
              ))}
            </div>
          )}
        </div>

        {!atBottom && !empty && (
          <button className="jump" onClick={jumpToLatest}>
            <DownIcon size={14} />
            Latest
          </button>
        )}
      </div>

      {!heroComposer && (
        <div className="dock">
          <div className="column">
            <Composer variant="dock" {...composer} />
            <p className="hint">Enter to send, Shift+Enter for a new line</p>
          </div>
        </div>
      )}

      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          <strong>Drop to attach PDF</strong>
          <span>One PDF per conversation, up to 10 MB</span>
        </div>
      )}
    </main>
  );
}
