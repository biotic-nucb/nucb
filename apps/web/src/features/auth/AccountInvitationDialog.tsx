import { useEffect, useId, useRef, type ReactNode } from "react";
import "./account-invitation-dialog.css";

export function AccountInvitationDialog({
  email,
  children,
  sending,
  error,
  onConfirm,
  onClose,
}: {
  email: string | null;
  children: ReactNode;
  sending: boolean;
  error?: string;
  onConfirm: (email: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const description = useId();

  useEffect(() => {
    const element = dialog.current;
    if (email && !element?.open) element?.showModal();
    if (!email && element?.open) element.close();
  }, [email]);

  return (
    <dialog
      className="account-invitation-dialog"
      ref={dialog}
      aria-labelledby={title}
      aria-describedby={description}
      onCancel={(event) => {
        if (sending) event.preventDefault();
      }}
      onClose={onClose}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (email && !sending) onConfirm(email);
        }}
      >
        <h2 id={title}>Invite a new user?</h2>
        <p id={description}>
          Send <strong>{email}</strong> an email to set up their NucleusB
          account {children}
        </p>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button
            className="button secondary"
            type="button"
            autoFocus
            disabled={sending}
            onClick={() => dialog.current?.close()}
          >
            Cancel
          </button>
          <button disabled={sending}>
            {sending ? "Sending…" : "Send invitation"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
