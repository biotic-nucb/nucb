import type { ReactNode, Ref } from "react";
import { DocumentWorkToggle } from "./DocumentWorkSidebar.js";

export function DocumentHeader({
  navigation,
  title,
  badge,
  metadata,
  actions,
  views,
  toolbarActions,
  toolbarNotice,
  headingRef,
  className = "",
  work,
}: {
  navigation?: ReactNode;
  title: string;
  badge: ReactNode;
  metadata: ReactNode;
  actions?: ReactNode;
  views?: ReactNode;
  toolbarActions?: ReactNode;
  toolbarNotice?: ReactNode;
  headingRef: Ref<HTMLElement>;
  className?: string;
  work: {
    open: boolean;
    changeOpen(open: boolean): void;
    commentCount?: number;
  };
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
      <div className="document-workspace-toolbar">
        {views}
        {toolbarNotice}
        <div
          className="document-workspace-actions"
          role="group"
          aria-label="Workspace controls"
        >
          {toolbarActions}
          <DocumentWorkToggle
            open={work.open}
            onChange={work.changeOpen}
            commentCount={work.commentCount}
          />
        </div>
      </div>
    </header>
  );
}
