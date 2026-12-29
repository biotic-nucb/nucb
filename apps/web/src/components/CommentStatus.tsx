import { useId, useLayoutEffect, useRef, useState } from "react";
import "./record-cards.css";

export type CommentDetails = {
  disposition: "open" | "closed";
  closureReason?: string | null;
  anchorHealth?: string;
  anchorFailureCode?: string | null;
  originLabel?: string;
};

export function CommentStatus({
  disposition,
  closureReason,
  anchorHealth,
  anchorFailureCode,
  originLabel,
}: CommentDetails) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLSpanElement>(null);
  const container = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    placement: "above" | "below";
  } | null>(null);
  const label = disposition === "closed" ? "Closed" : "Open";

  useLayoutEffect(() => {
    if (!visible) {
      setPosition(null);
      return;
    }
    const place = () => {
      if (!trigger.current || !popup.current) return;
      const target = trigger.current.getBoundingClientRect();
      const bounds = popup.current.getBoundingClientRect();
      const above = target.top - bounds.height - 8;
      setPosition({
        left: Math.max(
          12,
          Math.min(
            window.innerWidth - bounds.width - 12,
            target.right - bounds.width,
          ),
        ),
        top: above >= 12 ? above : target.bottom + 8,
        placement: above >= 12 ? "above" : "below",
      });
    };
    const dismiss = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setVisible(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setVisible(false);
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [visible]);

  const anchorDetail = !anchorHealth
    ? null
    : anchorHealth === "unanchored"
      ? "General page comment. No passage was selected."
      : anchorHealth === "attached"
        ? "Linked to the quoted passage in this version."
        : anchorFailureCode === "MULTIPLE_MATCHES" ||
            anchorHealth === "ambiguous"
          ? "The quoted passage matches more than one place. Its location needs review."
          : "The quoted passage could not be located in this version. Its original text is kept above.";
  return (
    <span
      className="comment-status"
      ref={container}
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
    >
      <button
        type="button"
        ref={trigger}
        className="text-button comment-status-link"
        aria-label={`Comment status: ${label}`}
        aria-describedby={visible ? id : undefined}
        onFocus={() => setVisible(true)}
        onBlur={() => setVisible(false)}
        onClick={() => setVisible(true)}
      >
        {label}
      </button>
      {visible ? (
        <span
          ref={popup}
          id={id}
          role="tooltip"
          className="comment-status-popup"
          data-placement={position?.placement}
          style={{
            left: position?.left ?? 0,
            top: position?.top ?? 0,
            visibility: position ? "visible" : "hidden",
          }}
        >
          <strong>{label}</strong>
          <span>
            {disposition === "closed"
              ? "Closed permanently. It cannot be edited or reopened. Start a new comment for further discussion."
              : "Open for discussion. Its author can edit it until it is closed."}
          </span>
          {closureReason ? <span>Closure reason: {closureReason}.</span> : null}
          {anchorDetail ? (
            <span>
              <b>Anchor:</b> {anchorDetail}
            </span>
          ) : null}
          {originLabel ? (
            <span>
              <b>Origin:</b> {originLabel}
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
