import { useState } from "react";
import { Link } from "react-router-dom";
import { RecordActionIcon } from "../../components/RecordActionIcon.js";

export function AgentDraftNotice({ reviewUrl }: { reviewUrl?: string }) {
  const [copyResult, setCopyResult] = useState("");
  return (
    <section className="notice info" aria-label="About this workspace">
      <p>
        This is your working draft—the same one available on the account
        website. These changes aren’t live yet, and publishing isn’t available
        in the agent browser.
      </p>
      <p>
        To continue editing or publish these changes, copy the URL below and
        open it in a separate browser where you’re signed in to your own
        account.{" "}
        <Link to="/workspace/agent-policy" target="_blank" rel="noreferrer">
          Why a separate browser?
        </Link>
      </p>
      {reviewUrl ? (
        <div className="draft-publication-url">
          <code>{reviewUrl}</code>
          <button
            type="button"
            className="icon-copy-button"
            aria-label="Copy publication review URL"
            title="Copy publication review URL"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(reviewUrl);
                setCopyResult("URL copied.");
              } catch {
                setCopyResult("Select and copy the URL above.");
              }
            }}
          >
            <RecordActionIcon name="copy" />
          </button>
        </div>
      ) : null}
      {copyResult ? <span role="status">{copyResult}</span> : null}
    </section>
  );
}
