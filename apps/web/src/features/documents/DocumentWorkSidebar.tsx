import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { RecordActionIcon } from "../../components/RecordActionIcon.js";
import { readLocalState, setLocalState } from "../../lib/local-state.js";

export function useDocumentWorkSidebar() {
  const [open, setOpen] = useState(
    () => readLocalState().documentWork?.expanded ?? true,
  );
  const [focusedCommentId, setFocusedCommentId] = useState<string | null>(null);
  const [heading, headingRef] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!heading) return;
    const measure = () => {
      heading
        .closest("main")
        ?.style.setProperty(
          "--document-work-heading-height",
          `${heading.getBoundingClientRect().height}px`,
        );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(heading);
    return () => observer.disconnect();
  }, [heading]);
  const { hash } = useLocation();
  const changeOpen = useCallback((expanded: boolean) => {
    setOpen(expanded);
    setLocalState("documentWork", { expanded });
    if (expanded && window.matchMedia("(max-width: 900px)").matches) {
      requestAnimationFrame(() => {
        document
          .getElementById("document-work-sidebar")
          ?.scrollIntoView({ block: "start" });
      });
    }
  }, []);
  const focusComment = useCallback((commentId: string) => {
    setFocusedCommentId(commentId);
    setOpen(true);
    setLocalState("documentWork", { expanded: true });
    requestAnimationFrame(() => {
      document.getElementById(`comment-${commentId}`)?.scrollIntoView({
        block: "nearest",
      });
    });
  }, []);
  useEffect(() => {
    if (hash.startsWith("#comment-")) focusComment(hash.slice(9));
  }, [hash, focusComment]);
  return { open, changeOpen, focusedCommentId, focusComment, headingRef };
}

export function DocumentWorkToggle({
  open,
  onChange,
  commentCount,
}: {
  open: boolean;
  onChange(open: boolean): void;
  commentCount?: number;
}) {
  return (
    <button
      type="button"
      className="button secondary document-work-toggle"
      aria-expanded={open}
      aria-controls="document-work-sidebar"
      title={open ? "Hide work sidebar" : "Show work sidebar"}
      onClick={() => onChange(!open)}
    >
      <RecordActionIcon name="sidebar" />
      Work
      {commentCount !== undefined && commentCount > 0 ? (
        <span className="document-work-count">
          <span aria-hidden="true">{commentCount}</span>
          <span className="sr-only">
            {commentCount} open feedback{" "}
            {commentCount === 1 ? "thread" : "threads"}
          </span>
        </span>
      ) : null}
    </button>
  );
}

export function DocumentWorkSidebar({
  open,
  children,
  feedback,
}: {
  open: boolean;
  children: ReactNode;
  feedback: ReactNode;
}) {
  return (
    <aside
      id="document-work-sidebar"
      className="document-sidebar"
      aria-label="Document work"
      hidden={!open}
    >
      {children}
      {feedback}
    </aside>
  );
}
