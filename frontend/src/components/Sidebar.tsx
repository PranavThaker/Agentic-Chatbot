import { useState } from "react";
import type { Thread } from "../types";
import { CloseIcon, PanelIcon, PlusIcon, SearchIcon } from "./icons";

interface Props {
  /** null while the list is still loading */
  threads: Thread[] | null;
  activeId: string;
  memoryOpen: boolean;
  open: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (thread: Thread) => void;
  onOpenMemory: () => void;
  onCollapse: () => void;
  onClose: () => void;
}

export default function Sidebar({
  threads,
  activeId,
  memoryOpen,
  open,
  onSelect,
  onNew,
  onDelete,
  onOpenMemory,
  onCollapse,
  onClose,
}: Props) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = (threads ?? []).filter((t) => t.title.toLowerCase().includes(needle));

  return (
    <>
      <div className={`scrim${open ? " open" : ""}`} onClick={onClose} aria-hidden="true" />
      <aside className={`sidebar${open ? " open" : ""}`} aria-label="Sidebar">
        <div className="sidebar-inner">
          <div className="bar">
            <span className="brand">Agentic Chatbot</span>
            <button
              className="icon-btn collapse"
              onClick={onCollapse}
              aria-label="Hide sidebar"
              title="Hide sidebar"
            >
              <PanelIcon />
            </button>
            <button className="icon-btn drawer-close" onClick={onClose} aria-label="Close sidebar">
              <CloseIcon />
            </button>
          </div>

          <div className="sidebar-actions">
            <button className="btn btn-outline new-chat" onClick={onNew}>
              New chat
              <PlusIcon />
            </button>
            {threads && threads.length > 0 && (
              <label className="search">
                <SearchIcon size={14} />
                <input
                  type="search"
                  value={query}
                  placeholder="Search conversations"
                  aria-label="Search conversations"
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && query) {
                      e.stopPropagation();
                      setQuery("");
                    }
                  }}
                />
              </label>
            )}
          </div>

          <nav className="thread-list" aria-label="Conversations">
            <span className="section-label label">Conversations</span>
            {threads === null && (
              <div className="thread-loading" aria-label="Loading conversations">
                <span className="skeleton" />
                <span className="skeleton" />
                <span className="skeleton" />
              </div>
            )}
            {threads?.length === 0 && (
              <p className="thread-empty">Your conversations will appear here.</p>
            )}
            {needle && shown.length === 0 && <p className="thread-empty">No matching titles.</p>}
            {shown.map((t) => {
              const active = !memoryOpen && t.id === activeId;
              return (
                <div key={t.id} className={`thread${active ? " active" : ""}`}>
                  <button
                    className="thread-title"
                    onClick={() => onSelect(t.id)}
                    aria-current={active ? "page" : undefined}
                    title={t.title}
                  >
                    {t.title}
                  </button>
                  <button
                    className="icon-btn thread-delete"
                    onClick={() => onDelete(t)}
                    aria-label={`Delete conversation: ${t.title}`}
                    title="Delete"
                  >
                    <CloseIcon size={14} />
                  </button>
                </div>
              );
            })}
          </nav>

          <button
            className={`nav-item caps${memoryOpen ? " active" : ""}`}
            onClick={onOpenMemory}
            aria-current={memoryOpen ? "page" : undefined}
          >
            Your memory
          </button>
        </div>
      </aside>
    </>
  );
}
