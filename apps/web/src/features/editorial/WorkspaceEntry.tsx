import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { api } from "../../lib/api.js";
import { EditorialDraftPreviewPage } from "./pages.js";

const exchanges = new Map<string, Promise<unknown>>();

export function WorkspaceEntry() {
  const { id = "" } = useParams();
  const [key, setKey] = useState(() =>
    new URLSearchParams(window.location.hash.slice(1)).get("key"),
  );
  const [ready, setReady] = useState(!key);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!key) return;
    // Strip the credential before rendering content or loading private assets.
    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search,
    );
    let active = true;
    let exchange = exchanges.get(key);
    if (!exchange) {
      exchange = api(`/workspace/${id}/session`, {
        method: "POST",
        body: JSON.stringify({ key }),
      });
      exchanges.set(key, exchange);
      void exchange.finally(() => exchanges.delete(key)).catch(() => undefined);
    }
    void exchange.then(
      (result) => {
        if (active) {
          const location = new URL(window.location.href);
          location.searchParams.set(
            "grant",
            (result as { grantId: string }).grantId,
          );
          window.history.replaceState(
            null,
            "",
            location.pathname + location.search,
          );
          setReady(true);
          setKey(null);
        }
      },
      (reason: unknown) => {
        if (active)
          setError(
            reason instanceof Error
              ? reason.message
              : "Unable to open this editing link.",
          );
      },
    );
    return () => {
      active = false;
    };
  }, [id, key]);
  if (error)
    return (
      <main id="main-content" className="narrow">
        <h1>Editing link unavailable</h1>
        <p role="alert">{error}</p>
        <p>
          Ask the assigned editor for a new editing link. No account login is
          needed here.
        </p>
      </main>
    );
  if (!ready)
    return (
      <main id="main-content" className="narrow">
        <p>Opening draft workspace…</p>
      </main>
    );
  return <EditorialDraftPreviewPage workspace />;
}
