import { useEffect, useId, useRef, useState } from "react";

interface Props {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Confirmation for destructive actions. The native <dialog> gives focus
 * trapping, Escape and focus restore without extra code.
 */
export default function ConfirmDialog({ title, body, confirmLabel, onConfirm, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [closing, setClosing] = useState(false);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  // let the exit transition play before the dialog is removed
  const finish = (then: () => void) => {
    if (closing) return;
    setClosing(true);
    setTimeout(then, 140);
  };

  return (
    <dialog
      ref={ref}
      className={`dialog${closing ? " closing" : ""}`}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        finish(onCancel);
      }}
      onClick={(e) => e.target === e.currentTarget && finish(onCancel)}
    >
      <div className="dialog-body">
        <h2 id={titleId}>{title}</h2>
        <p>{body}</p>
        <div className="dialog-actions">
          <button className="btn btn-outline" onClick={() => finish(onCancel)} autoFocus>
            Cancel
          </button>
          <button className="btn btn-danger" onClick={() => finish(onConfirm)}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
