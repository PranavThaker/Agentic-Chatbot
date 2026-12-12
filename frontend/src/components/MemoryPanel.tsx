import { useCallback, useEffect, useState } from "react";
import * as api from "../api";
import type { Memory } from "../types";
import ConfirmDialog from "./ConfirmDialog";
import NavToggle from "./NavToggle";

interface Props {
  onClose: () => void;
  onMenu: () => void;
  onExpand: () => void;
  onToast: (text: string) => void;
}

/** "Your memory" page, shown in place of the chat. Escape returns to the chat. */
export default function MemoryPanel({ onClose, onMenu, onExpand, onToast }: Props) {
  const [memories, setMemories] = useState<Memory[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<Memory | null>(null);
  const [leaving, setLeaving] = useState<number | null>(null);

  const load = useCallback(() => {
    setError(null);
    api
      .listMemories()
      .then(setMemories)
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(load, [load]);

  useEffect(() => {
    // Escape inside the confirm dialog closes only the dialog
    const onKey = (e: KeyboardEvent) =>
      e.key === "Escape" && !document.querySelector("dialog[open]") && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const forget = async (id: number) => {
    setAsking(null);
    setError(null);
    setLeaving(id);
    try {
      await api.deleteMemory(id);
      setMemories((ms) => (ms ?? []).filter((m) => m.id !== id));
      onToast("Memory forgotten");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLeaving(null);
    }
  };

  const count = memories?.length ?? 0;

  return (
    <main className="page" aria-labelledby="memory-title">
      <header className="bar">
        <NavToggle onMenu={onMenu} onExpand={onExpand} />
        <span className="crumb label">Index / Memory</span>
        <button className="btn btn-quiet bar-end" onClick={onClose}>
          Back to chat
        </button>
      </header>

      <div className="page-scroll">
        <div className="column">
          <div className="page-head">
            <div className="page-title">
              <h2 id="memory-title">Your memory</h2>
              {count > 0 && <span className="label muted">{count} saved</span>}
            </div>
            <p>
              Facts you asked me to remember. They are shared across your conversations and tied
              to this browser: clearing site data or switching browsers starts fresh.
            </p>
          </div>

          {error && (
            <div className="inline-error" role="alert">
              <span>{error}</span>
              <button className="btn btn-quiet" onClick={load}>
                Try again
              </button>
            </div>
          )}

          {memories === null && !error && (
            <div className="memory-loading" aria-label="Loading memories">
              <span className="skeleton" />
              <span className="skeleton" />
            </div>
          )}

          {memories?.length === 0 && (
            <div className="memory-empty">
              <strong>Nothing saved yet</strong>
              <span>
                Tell the assistant something about yourself and ask it to remember it, for example
                “Remember that I prefer short answers”.
              </span>
            </div>
          )}

          {count > 0 && (
            <ul className="memory-list">
              {memories!.map((m, i) => (
                <li key={m.id} className={leaving === m.id ? "leaving" : undefined}>
                  <span className="label muted index">{String(i + 1).padStart(2, "0")}</span>
                  <span className="fact">{m.fact}</span>
                  <button
                    className="btn btn-quiet forget"
                    onClick={() => setAsking(m)}
                    disabled={leaving !== null}
                  >
                    Forget
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {asking && (
        <ConfirmDialog
          title="Forget this memory?"
          body={asking.fact}
          confirmLabel="Forget"
          onConfirm={() => forget(asking.id)}
          onCancel={() => setAsking(null)}
        />
      )}
    </main>
  );
}
