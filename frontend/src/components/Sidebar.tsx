import type { Thread } from "../types";

interface Props {
  threads: Thread[];
  activeId: string;
  open: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onOpenMemory: () => void;
  onClose: () => void;
}

export default function Sidebar({
  threads,
  activeId,
  open,
  onSelect,
  onNew,
  onDelete,
  onOpenMemory,
  onClose,
}: Props) {
  return (
    <>
      {open && <div className="scrim" onClick={onClose} aria-hidden="true" />}
      <aside className={`sidebar${open ? " open" : ""}`} aria-label="Conversations">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          Agentic Chatbot
        </div>

        <button className="new-chat" onClick={onNew}>
          <span aria-hidden="true">+</span> New chat
        </button>

        <nav className="thread-list">
          {threads.length === 0 && (
            <p className="muted small pad">Your conversations will appear here.</p>
          )}
          {threads.map((t) => (
            <div key={t.id} className={`thread${t.id === activeId ? " active" : ""}`}>
              <button
                className="thread-title"
                onClick={() => onSelect(t.id)}
                aria-current={t.id === activeId ? "page" : undefined}
                title={t.title}
              >
                {t.title}
              </button>
              <button
                className="thread-delete"
                onClick={() => onDelete(t.id)}
                aria-label={`Delete conversation: ${t.title}`}
                title="Delete"
              >
                ×
              </button>
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <button className="ghost" onClick={onOpenMemory}>
            What I remember about you
          </button>
        </div>
      </aside>
    </>
  );
}
