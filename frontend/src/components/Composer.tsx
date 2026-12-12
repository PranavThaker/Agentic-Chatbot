import { useEffect, useRef } from "react";
import type { ChangeEvent, KeyboardEvent } from "react";
import type { Doc, Upload } from "../types";
import { ArrowIcon, CheckIcon, ClipIcon, CloseIcon, FileIcon } from "./icons";

export interface ComposerProps {
  draft: string;
  onDraft: (text: string) => void;
  sending: boolean;
  /** true while a PDF is being processed or the conversation is loading */
  blocked: boolean;
  doc: Doc | null;
  upload: Upload | undefined;
  onSend: (text: string) => void;
  onStop: () => void;
  onAttach: (file: File) => void;
  onDetach: () => void;
  onCancelUpload: () => void;
  onDismissUpload: () => void;
}

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** "hero" is the large box on a new chat, "dock" sits under a conversation. */
export default function Composer({
  variant,
  draft,
  onDraft,
  sending,
  blocked,
  doc,
  upload,
  onSend,
  onStop,
  onAttach,
  onDetach,
  onCancelUpload,
  onDismissUpload,
}: ComposerProps & { variant: "hero" | "dock" }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const hero = variant === "hero";
  const busy = upload !== undefined && upload.phase !== "failed";

  // sending the first message swaps the hero box for the dock: keep the cursor in it
  useEffect(() => {
    if (sending) area.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // grow with content, up to a limit
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 200) + "px";
  }, [draft]);

  const canSend = draft.trim() !== "" && !sending && !blocked;
  const submit = () => {
    if (canSend) onSend(draft.trim());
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

  const attachProps = {
    onClick: () => fileInput.current?.click(),
    disabled: busy || sending,
    title: doc ? "Replace the attached PDF" : "Attach a PDF to ask questions about it",
  };

  const input = (
    <textarea
      ref={area}
      value={draft}
      rows={hero ? 3 : 1}
      placeholder={doc ? "Ask about your PDF…" : "Message the assistant…"}
      aria-label="Message"
      onChange={(e) => onDraft(e.target.value)}
      onKeyDown={onKeyDown}
    />
  );

  const action = sending ? (
    <button className="btn btn-primary" onClick={onStop} aria-label="Stop generating">
      <span className="stop-square" aria-hidden="true" />
      Stop
    </button>
  ) : (
    <button className="btn btn-primary" onClick={submit} disabled={!canSend}>
      Send
      {hero && <ArrowIcon />}
    </button>
  );

  const percent = Math.round((upload?.progress ?? 0) * 100);

  return (
    <div className={`composer${hero ? " hero-composer" : ""}`}>
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={onFile}
      />

      {doc && (
        <div className={`file${doc.removing ? " removing" : ""}`}>
          <FileIcon />
          <span className="file-name">{doc.name}</span>
          {doc.size !== undefined && <span className="file-meta">{formatSize(doc.size)}</span>}
          <span className="file-state ready">
            <CheckIcon size={13} />
            {doc.removing ? "Removing…" : "Ready"}
          </span>
          <button
            className="icon-btn"
            onClick={onDetach}
            disabled={doc.removing}
            aria-label="Remove PDF"
            title="Remove PDF"
          >
            <CloseIcon size={14} />
          </button>
        </div>
      )}

      {upload && (
        <div className={`file ${upload.phase}`} role={upload.phase === "failed" ? "alert" : "status"}>
          <FileIcon />
          <span className="file-name">{upload.file.name}</span>
          <span className="file-meta">{formatSize(upload.file.size)}</span>
          {upload.phase === "failed" ? (
            <>
              <span className="file-state failed-text">{upload.error}</span>
              {upload.canRetry && (
                <button className="btn btn-quiet" onClick={() => onAttach(upload.file)}>
                  Retry
                </button>
              )}
              <button className="icon-btn" onClick={onDismissUpload} aria-label="Dismiss">
                <CloseIcon size={14} />
              </button>
            </>
          ) : (
            <>
              <span className="file-state">
                {upload.phase === "uploading" ? `Uploading ${percent}%` : "Reading and indexing…"}
              </span>
              {upload.phase === "uploading" ? (
                <button className="icon-btn" onClick={onCancelUpload} aria-label="Cancel upload">
                  <CloseIcon size={14} />
                </button>
              ) : (
                <span className="icon-space" />
              )}
              <span
                className="progress"
                style={{ width: upload.phase === "uploading" ? `${percent}%` : undefined }}
                aria-hidden="true"
              />
            </>
          )}
        </div>
      )}

      {hero ? (
        <>
          {input}
          <div className="composer-tools">
            <div className="composer-meta">
              <button className="btn btn-quiet" {...attachProps}>
                <ClipIcon />
                Attach PDF
              </button>
              <span className="limit">PDF only · up to 10 MB</span>
            </div>
            {action}
          </div>
        </>
      ) : (
        <div className="composer-row">
          <button className="icon-btn" aria-label="Attach a PDF" {...attachProps}>
            <ClipIcon size={18} />
          </button>
          {input}
          {action}
        </div>
      )}
    </div>
  );
}
