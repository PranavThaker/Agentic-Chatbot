import { isValidElement, memo, useRef, useState } from "react";
import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { ChatMessage } from "../types";
import { CheckIcon, CopyIcon } from "./icons";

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
  // react-markdown marks the fence language as <code class="language-xx">
  const className = isValidElement<{ className?: string }>(children) ? children.props.className : "";
  const language = /language-([\w+#-]+)/.exec(className ?? "")?.[1] ?? "code";
  return (
    <div className="code-block">
      <div className="code-head">
        <span className="label">{language}</span>
        <button className="copy label" onClick={copy}>
          <CopyIcon size={13} />
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre ref={ref}>{children}</pre>
    </div>
  );
}

function CopyReply({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable (e.g. insecure context) */
    }
  };
  return (
    <div className="message-actions">
      <button className="copy label" onClick={copy}>
        {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
        {copied ? "Copied" : "Copy reply"}
      </button>
    </div>
  );
}

function MessageBubble({ message }: { message: ChatMessage }) {
  // messages sent just now slide in; loaded history fades in as one block
  const fresh = /^[ua]-\d+$/.test(message.id) ? " fresh" : "";

  if (message.role === "user") {
    return (
      <div className={`row user${fresh}`}>
        <div className="row-inner">
          <div className="role label">You</div>
          <div className="body">{message.content}</div>
        </div>
      </div>
    );
  }

  const tools = message.tools ?? [];
  const waiting = message.streaming && !message.content && tools.length === 0;
  const stopped = !message.streaming && !message.content && !message.error;

  return (
    <div className={`row assistant${fresh}`}>
      <div className="row-inner">
        <div className="role label">Assistant</div>
        <div className="body">
          {tools.length > 0 && (
            <div className="tools" aria-label="Tools used">
              {tools.map((t, i) => (
                <span key={i} className={`chip label${t.done ? "" : " working"}`}>
                  {t.done ? <CheckIcon size={12} /> : <span className="spinner" aria-hidden="true" />}
                  <span>{TOOL_LABELS[t.name] ?? t.name}</span>
                </span>
              ))}
            </div>
          )}
          {waiting && (
            <div className="thinking" role="status" aria-label="Thinking">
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
          {stopped && <p className="muted stopped">Stopped before a reply was written.</p>}
          {message.error && (
            <div className="msg-error" role="alert">
              {message.error}
            </div>
          )}
          {message.content && !message.streaming && <CopyReply text={message.content} />}
        </div>
      </div>
    </div>
  );
}

export default memo(MessageBubble);
