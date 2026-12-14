import { useId, useRef, useState, type FormEvent } from "react";
import { api, ApiError } from "../../lib/api.js";

const deploymentVersion = import.meta.env.VITE_NUCB_DEPLOYMENT_VERSION;

export function ProblemReport() {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || !message.trim()) return;

    setError("");
    setSubmitting(true);
    try {
      await api("/problem-reports", {
        method: "POST",
        body: JSON.stringify({
          message: message.trim(),
          deploymentVersion: deploymentVersion || undefined,
        }),
      });
      setSubmitted(true);
    } catch (error) {
      setError(
        error instanceof ApiError && [401, 429].includes(error.status)
          ? error.message
          : "Your report could not be submitted. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <button
        className="problem-report-link"
        type="button"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        Report a problem
      </button>
      <dialog
        ref={dialog}
        className="problem-report-dialog"
        aria-labelledby={headingId}
        onCancel={(event) => {
          if (submitting) event.preventDefault();
        }}
        onClose={() => {
          setMessage("");
          setError("");
          setSubmitted(false);
        }}
      >
        <h2 id={headingId}>Report a problem</h2>
        {deploymentVersion && (
          <p className="problem-report-version">Version {deploymentVersion}</p>
        )}
        {submitted ? (
          <form method="dialog">
            <p role="status">Thanks. Your report was submitted.</p>
            <div className="form-actions">
              <button className="button" autoFocus>
                Done
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={submit}>
            <label>
              Problem, comment, or suggestion
              <textarea
                rows={6}
                required
                maxLength={5000}
                value={message}
                readOnly={submitting}
                onChange={(event) => setMessage(event.target.value)}
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <div className="form-actions">
              <button
                className="button secondary"
                type="button"
                disabled={submitting}
                onClick={() => dialog.current?.close()}
              >
                Cancel
              </button>
              <button
                className="button"
                disabled={submitting || !message.trim()}
              >
                {submitting ? "Sending…" : "Send report"}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
