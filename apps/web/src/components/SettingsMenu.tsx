import { useEffect, useId, useRef, useState } from "react";
import { setDarkMode, useDarkMode } from "../lib/theme.js";
import "./settings-menu.css";

export function SettingsMenu() {
  const [open, setOpen] = useState(false);
  const darkMode = useDarkMode();
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    toggle.current?.focus();
    const dismiss = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div
      className="settings-menu"
      ref={container}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        type="button"
        className="settings-trigger button secondary compact"
        ref={trigger}
        aria-label="Settings"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m9 3-.5 2-2 1L4.5 5.5 2 10l1.5 1.5v2L2 15l2.5 4.5 2-.5 2 1L9 22h6l.5-2 2-1 2 .5L22 15l-1.5-1.5v-2L22 10l-2.5-4.5-2 .5-2-1-.5-2Z" />
          <circle cx="12" cy="12.5" r="3" />
        </svg>
      </button>
      {open ? (
        <div
          id={id}
          className="settings-dropdown"
          role="dialog"
          aria-label="Settings"
        >
          <p className="settings-heading">Settings</p>
          <div className="settings-option">
            <span id={`${id}-dark-mode`}>Dark mode</span>
            <button
              ref={toggle}
              type="button"
              className="theme-switch"
              role="switch"
              aria-checked={darkMode}
              aria-labelledby={`${id}-dark-mode`}
              onClick={() => setDarkMode(!darkMode)}
            >
              <span className="theme-switch-thumb" />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
