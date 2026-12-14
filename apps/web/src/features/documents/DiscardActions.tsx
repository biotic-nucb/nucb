import { useLayoutEffect, useId, useRef, useState } from "react";
import { RecordActionIcon } from "../../components/RecordActionIcon.js";

export function DiscardActions({
  disabled,
  canDiscardEdits,
  onDiscardEdits,
  onDiscardDraft,
}: {
  disabled: boolean;
  canDiscardEdits: boolean;
  onDiscardEdits(): void;
  onDiscardDraft?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      if (!trigger.current || !popup.current) return;
      const target = trigger.current.getBoundingClientRect();
      const bounds = popup.current.getBoundingClientRect();
      setPosition({
        left: Math.max(
          12,
          Math.min(target.left, window.innerWidth - bounds.width - 12),
        ),
        top: target.bottom + 6,
      });
    };
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    place();
    popup.current
      ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
      ?.focus();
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
  }, [open]);
  const choose = (action: () => void) => {
    setOpen(false);
    action();
    trigger.current?.focus();
  };
  return (
    <div
      className="discard-actions"
      ref={root}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="button secondary"
        disabled={disabled}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        Discard <RecordActionIcon name="chevron" />
      </button>
      {open ? (
        <div
          ref={popup}
          id={id}
          className="discard-options"
          role="group"
          aria-label="Discard options"
          style={{
            ...position,
            maxHeight: `calc(100dvh - ${position.top + 12}px)`,
          }}
        >
          <button
            type="button"
            disabled={disabled || !canDiscardEdits}
            aria-labelledby={`${id}-edits-label`}
            aria-describedby={`${id}-edits-help`}
            onClick={() => choose(onDiscardEdits)}
          >
            <strong id={`${id}-edits-label`}>Discard unsaved edits</strong>
            <span id={`${id}-edits-help`}>
              Restore the last saved draft. Saved changes and agent work are
              kept.
            </span>
          </button>
          {onDiscardDraft ? (
            <button
              type="button"
              className="discard-entire-draft"
              disabled={disabled}
              aria-labelledby={`${id}-draft-label`}
              aria-describedby={`${id}-draft-help`}
              onClick={() => choose(onDiscardDraft)}
            >
              <strong id={`${id}-draft-label`}>Discard entire draft</strong>
              <span id={`${id}-draft-help`}>
                Delete this unpublished draft, including saved changes and agent
                work. The published document stays unchanged.
              </span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
