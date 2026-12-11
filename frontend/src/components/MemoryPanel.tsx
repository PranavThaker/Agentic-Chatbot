import { useEffect, useState } from "react";
import * as api from "../api";
import type { Memory } from "../types";

export default function MemoryPanel({ onClose }: { onClose: () => void }) {
  const [memories, setMemories] = useState<Memory[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .listMemories()
      .then(setMemories)
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const forget = async (id: number) => {
    try {
      await api.deleteMemory(id);
      setMemories((ms) => (ms ?? []).filter((m) => m.id !== id));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="memory-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="memory-title">What I remember about you</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <p className="muted small">
          Facts you asked me to remember. They are shared across your conversations and tied to this browser: clearing site data or switching browsers starts fresh.
        </p>
        {error && <p className="notice-inline">{error}</p>}
        {memories === null && !error && <p className="muted">Loading…</p>}
        {memories?.length === 0 && (
          <p className="muted">
            Nothing saved yet. Try telling the assistant something about yourself and asking it
            to remember it.
          </p>
        )}
        <ul className="memory-list">
          {memories?.map((m) => (
            <li key={m.id}>
              <span>{m.fact}</span>
              <button className="ghost danger" onClick={() => forget(m.id)}>
                Forget
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
