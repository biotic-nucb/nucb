import { NavLink } from "react-router-dom";
import "./settings.css";

export function SettingsLink() {
  return (
    <NavLink
      className="settings-trigger button secondary compact"
      to="/settings"
      aria-label="Settings"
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
    </NavLink>
  );
}
