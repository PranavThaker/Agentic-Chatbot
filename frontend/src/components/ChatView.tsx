import { useEffect, useLayoutEffect, useRef } from "react";
import type { ChatMessage } from "../types";
import MessageBubble from "./MessageBubble";
import Composer from "./Composer";

const SUGGESTIONS = [
  "What is 18% of 2,450?",
  "What day is it today?",
  "What's the weather in Ahmedabad?",
  "Remember that I prefer short answers",
];

interface Props {
  title: string;
  messages: ChatMessage[];
  docName: string | null;
  sending: boolean;
  uploading: boolean;
  notice: string | null;
  onDismissNotice: () => void;
  onSend: (text: string) => void;
  onStop: () => void;
  onAttach: (file: File) => void;
  onDetach: () => void;
  onMenu: () => void;
}

export default function ChatView({
  title,
  messages,
  docName,
  sending,
  uploading,
  notice,
  onDismissNotice,
  onSend,
  onStop,
  onAttach,
  onDetach,
  onMenu,
}: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  // follow the reply as it streams, unless the user scrolled up to read
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // a freshly opened chat starts at the bottom
  useEffect(() => {
    stickToBottom.current = true;
  }, [title]);

  return (
    <main className="chat">
      <header className="chat-header">
        <button className="icon-btn menu" onClick={onMenu} aria-label="Open conversations">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
        <h1 title={title}>{title}</h1>
      </header>

      {notice && (
        <div className="notice" role="alert">
          <span>{notice}</span>
          <button className="icon-btn" onClick={onDismissNotice} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}

      <div className="messages" ref={scroller} onScroll={onScroll}>
        {messages.length === 0 ? (
          <div className="empty">
            <h2>What can I help with?</h2>
            <p className="muted">
              I can search the web, do maths, check the weather and stock prices, remember things
              about you, and answer questions about a PDF you attach.
            </p>
            <div className="suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s} className="suggestion" onClick={() => onSend(s)} disabled={sending}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="thread-col">
            {messages.map((m) => (
              <MessageBubble key={m.id} message={m} />
            ))}
          </div>
        )}
      </div>

      <Composer
        sending={sending}
        uploading={uploading}
        docName={docName}
        onSend={onSend}
        onStop={onStop}
        onAttach={onAttach}
        onDetach={onDetach}
      />
    </main>
  );
}
