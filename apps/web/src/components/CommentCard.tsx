import type { ReactNode } from "react";
import { CommentStatus, type CommentDetails } from "./CommentStatus.js";
import {
  RecordMetadata,
  RecordTime,
  type RecordDensity,
} from "./RecordMetadata.js";
import "./record-cards.css";

export function CommentCard({
  id,
  quote,
  body,
  author,
  agentName,
  createdAt,
  density = "comfortable",
  focused = false,
  feedback = false,
  onFocusAnchor,
  actions,
  ...details
}: CommentDetails & {
  id: string;
  quote: string;
  body: string;
  author: string;
  agentName?: string | null;
  createdAt?: string;
  density?: RecordDensity;
  focused?: boolean;
  feedback?: boolean;
  onFocusAnchor?: () => void;
  actions?: ReactNode;
}) {
  return (
    <li
      id={`comment-${id}`}
      className={`record-card comment-card${details.anchorHealth && details.anchorHealth !== "attached" ? " unanchored" : ""}${focused ? " focused" : ""}`}
      data-density={density}
    >
      <div className="record-header comment-header">
        <div className="comment-header-copy">
          <div className="comment-attribution">
            {feedback ? (
              <span className="record-badge" data-tone="feedback">
                Feedback
              </span>
            ) : null}
            <RecordMetadata
              items={[
                <span
                  className="comment-author"
                  aria-label={`Comment author: ${author}`}
                >
                  {author}
                  {agentName ? ` via ${agentName}` : ""}
                </span>,
                createdAt ? <RecordTime value={createdAt} /> : null,
                <CommentStatus {...details} />,
                details.anchorHealth === "unanchored"
                  ? "General page comment"
                  : null,
              ]}
            />
          </div>
        </div>
        {actions ? (
          <div className="record-actions comment-actions">{actions}</div>
        ) : null}
      </div>
      {details.anchorHealth !== "unanchored" && quote ? (
        <blockquote className="comment-anchor" aria-label="Quoted passage">
          {onFocusAnchor ? (
            <button
              className="comment-focus-link"
              type="button"
              onClick={onFocusAnchor}
              aria-label={`Highlight quoted passage: ${quote}`}
            >
              {quote}
            </button>
          ) : (
            quote
          )}
        </blockquote>
      ) : null}
      <p className="comment-body">{body}</p>
    </li>
  );
}
