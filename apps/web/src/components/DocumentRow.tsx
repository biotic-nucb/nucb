import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { DOCUMENT_TYPE_LABELS, type DocumentTypeData } from "@nucb/contracts";
import { RecordMetadata, type RecordDensity } from "./RecordMetadata.js";
import "./record-cards.css";

export type DocumentReference = {
  title: string;
  href?: string;
  documentType?: DocumentTypeData;
};

// Use the same document identity in rows and in a comment's document context.
export function DocumentIdentity({
  title,
  href,
  children,
  expandLink = false,
}: DocumentReference & { children?: ReactNode; expandLink?: boolean }) {
  return (
    <div className="document-identity">
      <div className="document-identity-copy">
        {href ? (
          <Link
            className={`record-title${expandLink ? " record-card-link" : ""}`}
            to={href}
          >
            {title}
          </Link>
        ) : (
          <strong className="record-title">{title}</strong>
        )}
        {children}
      </div>
    </div>
  );
}

export type DocumentBadge = {
  label: string;
  tone?: "neutral" | "info" | "draft";
};

/** Canonical document list item; optional content never changes the title/action layout. */
export function DocumentRow({
  title,
  href,
  documentType,
  metadata = [],
  badges = [],
  actions,
  author,
  description,
  children,
  density = "comfortable",
  showTypeLabel = true,
}: DocumentReference & {
  metadata?: ReactNode[];
  badges?: DocumentBadge[];
  actions?: ReactNode;
  author?: string | null;
  description?: ReactNode;
  children?: ReactNode;
  density?: RecordDensity;
  showTypeLabel?: boolean;
}) {
  return (
    <li
      className="record-card document-row"
      data-density={density}
      data-clickable={href ? "true" : undefined}
    >
      <div className="record-header">
        <DocumentIdentity
          title={title}
          href={href}
          documentType={documentType}
          expandLink={Boolean(href)}
        />
        {actions ? <div className="record-actions">{actions}</div> : null}
      </div>
      <div className="record-secondary">
        {badges.length ? (
          <div className="record-badges">
            {badges.map(({ label, tone = "neutral" }) => (
              <span key={label} className="record-badge" data-tone={tone}>
                {label}
              </span>
            ))}
          </div>
        ) : null}
        <RecordMetadata
          items={[
            showTypeLabel && documentType
              ? DOCUMENT_TYPE_LABELS[documentType]
              : null,
            ...metadata,
          ]}
        />
        {author ? <span className="record-author">{author}</span> : null}
      </div>
      {description ? (
        <div className="record-description">{description}</div>
      ) : null}
      {children ? <div className="record-details">{children}</div> : null}
    </li>
  );
}
