import { memo, useRef, useState } from "react";
import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { ChatMessage } from "../types";

const TOOL_LABELS: Record<string, string> = {
  calculator: "Calculator",
  tavily_search: "Web search",
  get_current_weather: "Weather",
  get_stock_price: "Stock price",
  get_current_datetime: "Date and time",
  save_memory: "Saved to memory",
  forget_memory: "Removed from memory",
  search_documents: "Searched your PDF",
};

function CodeBlock({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(ref.current?.innerText ?? "");
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable (e.g. insecure context) */
    }
  };
  return (
    <div className="code-block">
      <button className="copy" onClick={copy}>
        {copied ? "Copied" : "Copy"}
      </button>
      <pre ref={ref}>{children}</pre>
    </div>
  );
}

function MessageBubble({ message }: { message: ChatMessage }) {
  if (message.role === "user") {
    return (
      <div className="row user">
        <div className="bubble user-bubble">{message.content}</div>
      </div>
    );
  }

  const waiting = message.streaming && !message.content && !(message.tools?.length ?? 0);

  return (
    <div className="row assistant">
      <div className="avatar" aria-hidden="true" />
      <div className="assistant-body">
        {message.tools && message.tools.length > 0 && (
          <div className="tools" aria-label="Tools used">
            {message.tools.map((t, i) => (
              <span key={i} className={`chip${t.done ? "" : " working"}`}>
                {t.done ? (
                  <span aria-hidden="true">✓</span>
                ) : (
                  <span className="spinner" aria-hidden="true" />
                )}
                <span>{TOOL_LABELS[t.name] ?? t.name}</span>
              </span>
            ))}
          </div>
        )}
        {waiting && (
          <div className="thinking" aria-label="Thinking">
            <span /><span /><span />
          </div>
        )}
        {message.content && (
          <div className={`markdown${message.streaming ? " streaming" : ""}`}>
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                pre: CodeBlock,
                a: ({ href, children }) => (
                  <a href={href} target="_blank" rel="noreferrer noopener">
                    {children}
                  </a>
                ),
              }}
            >
              {message.content}
            </ReactMarkdown>
          </div>
        )}
        {message.error && (
          <div className="msg-error" role="alert">
            {message.error}
          </div>
        )}
      </div>
    </div>
  );
}

export default memo(MessageBubble);
