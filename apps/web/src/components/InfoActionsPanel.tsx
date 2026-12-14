import type { ReactNode } from "react";
import "./info-actions-panel.css";

/** A consistent informational strip with contextual actions. */
export function InfoActionsPanel({
  label,
  children,
  actions,
  actionsLabel,
  actionsRole = "group",
  actionsAlign = "start",
  className = "",
}: {
  label: string;
  children: ReactNode;
  actions: ReactNode;
  actionsLabel: string;
  actionsRole?: "group" | "navigation";
  actionsAlign?: "start" | "end";
  className?: string;
}) {
  return (
    <section
      className={`notice info info-actions-panel ${className}`}
      role="group"
      aria-label={label}
      data-actions-align={actionsAlign}
    >
      <div className="info-actions-panel-copy">{children}</div>
      <div
        className="info-actions-panel-actions"
        role={actionsRole}
        aria-label={actionsLabel}
      >
        {actions}
      </div>
    </section>
  );
}
