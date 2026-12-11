import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent } from "react";

interface Props {
  sending: boolean;
  uploading: boolean;
  docName: string | null;
  onSend: (text: string) => void;
  onStop: () => void;
  onAttach: (file: File) => void;
  onDetach: () => void;
}

export default function Composer({
  sending,
  uploading,
  docName,
  onSend,
  onStop,
  onAttach,
  onDetach,
}: Props) {
  const [text, setText] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // grow with content, up to a limit
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 200) + "px";
  }, [text]);

  const submit = () => {
    const value = text.trim();
    if (!value || sending) return;
    onSend(value);
    setText("");
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onAttach(file);
    e.target.value = ""; // allow picking the same file again
  };

  return (
    <div className="composer-wrap">
      {(docName || uploading) && (
        <div className="doc-chip">
          <span className="doc-icon" aria-hidden="true">PDF</span>
          <span className="doc-name">{uploading ? "Reading PDF…" : docName}</span>
          {!uploading && (
            <button className="icon-btn" onClick={onDetach} aria-label="Remove PDF">
              ×
            </button>
          )}
        </div>
      )}
      <div className="composer">
        <input
          ref={fileInput}
          type="file"
          accept="application/pdf,.pdf"
          hidden
          onChange={onFile}
        />
        <button
          className="icon-btn attach"
          onClick={() => fileInput.current?.click()}
          disabled={uploading || sending}
          aria-label="Attach a PDF"
          title="Attach a PDF to ask questions about it"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m21.4 11.1-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8" />
          </svg>
        </button>
        <textarea
          ref={area}
          value={text}
          rows={1}
          placeholder="Message the assistant…"
          aria-label="Message"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {sending ? (
          <button className="send stop" onClick={onStop} aria-label="Stop generating">
            <span className="stop-square" />
          </button>
        ) : (
          <button className="send" onClick={submit} disabled={!text.trim()} aria-label="Send">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 19V5M5 12l7-7 7 7" />
            </svg>
          </button>
        )}
      </div>
      <p className="hint">Enter to send, Shift+Enter for a new line</p>
    </div>
  );
}
