import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useLocation } from "react-router-dom";
import { readLocalState, setLocalState } from "../../lib/local-state.js";

export function useDocumentWorkSidebar() {
  const [open, setOpen] = useState(
    () => readLocalState().documentWork?.expanded ?? true,
  );
  const [commentFocus, setCommentFocus] = useState<{ id: string } | null>(null);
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
    setCommentFocus({ id: commentId });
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
  return {
    open,
    changeOpen,
    commentFocus,
    focusedCommentId: commentFocus?.id ?? null,
    focusComment,
    headingRef,
  };
}

const MIN_WORK_SIDEBAR_WIDTH = 272;
const DEFAULT_WORK_SIDEBAR_WIDTH = 352;
const WORK_SIDEBAR_KEY_STEP = 24;

export function DocumentWorkSidebar({
  open,
  onChange,
  commentCount,
  children,
  feedback,
}: {
  open: boolean;
  onChange(open: boolean): void;
  commentCount?: number;
  children: ReactNode;
  feedback: ReactNode;
}) {
  const sidebarRef = useRef<HTMLElement>(null);
  const resizeStart = useRef<{ pointerId: number; x: number; width: number }>(
    null,
  );
  const [layoutWidth, setLayoutWidth] = useState(0);
  const [preferredWidth, setPreferredWidth] = useState(
    DEFAULT_WORK_SIDEBAR_WIDTH,
  );
  useEffect(() => {
    const layout = sidebarRef.current?.parentElement;
    if (!layout) return;
    const measure = () => setLayoutWidth(layout.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(layout);
    return () => observer.disconnect();
  }, []);

  const maxWidth = layoutWidth
    ? Math.max(MIN_WORK_SIDEBAR_WIDTH, Math.floor(layoutWidth * 0.55))
    : DEFAULT_WORK_SIDEBAR_WIDTH;
  const width = Math.min(preferredWidth, maxWidth);
  const resize = (nextWidth: number) => {
    setPreferredWidth(
      Math.max(
        MIN_WORK_SIDEBAR_WIDTH,
        Math.min(Math.round(nextWidth), maxWidth),
      ),
    );
  };
  const action = open ? "Hide work sidebar" : "Show work sidebar";
  const feedbackDescription =
    commentCount !== undefined && commentCount > 0
      ? `${commentCount} open feedback ${commentCount === 1 ? "thread" : "threads"}`
      : undefined;

  return (
    <>
      <div className="document-work-divider">
        <div className="document-work-divider-controls">
          <button
            type="button"
            className="document-work-toggle"
            aria-expanded={open}
            aria-controls="document-work-sidebar"
            aria-label={action}
            aria-description={feedbackDescription}
            title={action}
            onClick={() => onChange(!open)}
          >
            <span aria-hidden="true">{open ? ">>" : "<<"}</span>
          </button>
          {open ? (
            <div
              className="document-work-resize"
              role="separator"
              tabIndex={0}
              aria-label="Resize Work sidebar"
              aria-orientation="vertical"
              aria-controls="document-work-sidebar"
              aria-valuemin={MIN_WORK_SIDEBAR_WIDTH}
              aria-valuemax={maxWidth}
              aria-valuenow={width}
              aria-valuetext={`${width} pixels`}
              onPointerDown={(event) => {
                if (event.button !== 0 || !event.isPrimary) return;
                event.preventDefault();
                resizeStart.current = {
                  pointerId: event.pointerId,
                  x: event.clientX,
                  width,
                };
                event.currentTarget.setPointerCapture(event.pointerId);
                event.currentTarget.focus({ preventScroll: true });
              }}
              onPointerMove={(event) => {
                const start = resizeStart.current;
                if (!start || start.pointerId !== event.pointerId) return;
                resize(start.width + start.x - event.clientX);
              }}
              onLostPointerCapture={(event) => {
                if (resizeStart.current?.pointerId === event.pointerId) {
                  resizeStart.current = null;
                }
              }}
              onKeyDown={(event) => {
                const nextWidth = {
                  ArrowLeft: width + WORK_SIDEBAR_KEY_STEP,
                  ArrowRight: width - WORK_SIDEBAR_KEY_STEP,
                  Home: MIN_WORK_SIDEBAR_WIDTH,
                  End: maxWidth,
                }[event.key];
                if (nextWidth === undefined) return;
                event.preventDefault();
                resize(nextWidth);
              }}
            >
              <span aria-hidden="true">⋮</span>
            </div>
          ) : null}
        </div>
      </div>
      <aside
        ref={sidebarRef}
        id="document-work-sidebar"
        className="document-sidebar"
        aria-label="Document work"
        hidden={!open}
        style={{ "--document-work-width": `${width}px` } as CSSProperties}
      >
        {children}
        {feedback}
      </aside>
    </>
  );
}
