import type { ReactNode, Ref } from "react";

export function DocumentHeader({
  navigation,
  title,
  badge,
  metadata,
  actions,
  views,
  toolbarNotice,
  headingRef,
  className = "",
}: {
  navigation?: ReactNode;
  title: string;
  badge: ReactNode;
  metadata: ReactNode;
  actions?: ReactNode;
  views?: ReactNode;
  toolbarNotice?: ReactNode;
  headingRef: Ref<HTMLElement>;
  className?: string;
}) {
  return (
    <header
      ref={headingRef}
      className={`document-work-heading document-page-header ${className}`}
    >
      {navigation}
      <div className="document-identity-row">
        <div className="document-identity-copy">
          <div className="document-title-row">
            <h1>{title}</h1>
            {badge}
          </div>
          <p className="document-header-metadata">{metadata}</p>
        </div>
        {actions ? (
          <div
            className="document-header-actions"
            role="group"
            aria-label="Document actions"
          >
            {actions}
          </div>
        ) : null}
      </div>
      {views || toolbarNotice ? (
        <div className="document-workspace-toolbar">
          {views}
          {toolbarNotice}
        </div>
      ) : null}
    </header>
  );
}
