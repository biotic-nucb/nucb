import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import type { EmailPreferencesData } from "@nucb/contracts";
import { api } from "../../lib/api.js";
import { useAuth } from "./AuthContext.js";

const path = "/auth/email-preferences";
const preferenceKey = ["email-preferences"];

export function EmailPreferencesSection() {
  const { user } = useAuth();
  const client = useQueryClient();
  const queryKey = [...preferenceKey, user?.id];
  const preferences = useQuery({
    queryKey,
    queryFn: ({ signal }) => api<EmailPreferencesData>(path, { signal }),
    refetchOnWindowFocus: "always",
  });
  const update = useMutation({
    mutationFn: (enabled: boolean) =>
      api<EmailPreferencesData>(path, {
        method: "PUT",
        body: JSON.stringify({ enabled }),
      }),
    async onMutate() {
      await client.cancelQueries({ queryKey });
    },
    onSuccess(next) {
      client.setQueryData(queryKey, next);
    },
  });
  const current = preferences.data;
  return (
    <section
      id="emails"
      className="form-card settings-section"
      aria-labelledby="emails-heading"
    >
      <h2 id="emails-heading">Manage emails</h2>
      {preferences.isPending && <p role="status">Loading email preferences…</p>}
      {preferences.isError && (
        <p className="notice error" role="alert">
          {preferences.error.message}
        </p>
      )}
      {current && (
        <>
          <p>{current.email}</p>
          <div className="settings-option">
            <p role="status">
              {current.enabled ? "Emails are on" : "Emails are off"}
            </p>
            <button
              aria-label="NucleusB emails"
              aria-checked={current.enabled}
              className="theme-switch"
              disabled={update.isPending}
              onClick={() => update.mutate(!current.enabled)}
              role="switch"
              type="button"
            >
              <span className="theme-switch-thumb" />
            </button>
          </div>
          <p>
            Turning off emails also stops password reset and verification
            messages.
          </p>
        </>
      )}
      {update.isError && (
        <p className="notice error" role="alert">
          {update.error.message}
        </p>
      )}
    </section>
  );
}

export function UnsubscribePage() {
  const { hash } = useLocation();
  const token = new URLSearchParams(hash.slice(1)).get("token");
  const client = useQueryClient();
  const unsubscribe = useMutation({
    mutationFn: () =>
      api<void>("/auth/unsubscribe", {
        method: "POST",
        body: JSON.stringify({ token }),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: preferenceKey }),
  });
  return (
    <main id="main-content" className="auth-page">
      <section className="auth-card">
        <h1>Unsubscribe from NucleusB emails</h1>
        {unsubscribe.isSuccess ? (
          <>
            <p role="status">You’re unsubscribed from NucleusB emails.</p>
            <Link to="/settings#emails">Manage emails</Link>
          </>
        ) : token ? (
          <>
            <p>
              Turn off emails for this address, including password reset and
              verification messages.
            </p>
            {unsubscribe.isError && (
              <p className="notice error" role="alert">
                {unsubscribe.error.message}
              </p>
            )}
            <button
              type="button"
              disabled={unsubscribe.isPending}
              onClick={() => unsubscribe.mutate()}
            >
              {unsubscribe.isPending ? "Unsubscribing…" : "Unsubscribe"}
            </button>
          </>
        ) : (
          <p className="notice error" role="alert">
            This unsubscribe link is invalid.
          </p>
        )}
      </section>
    </main>
  );
}
