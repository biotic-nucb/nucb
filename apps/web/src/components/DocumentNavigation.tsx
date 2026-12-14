import type { MouseEventHandler, ReactNode } from "react";
import { Link, type LinkProps } from "react-router-dom";
import "./document-navigation.css";

type BackNavigationProps = { children: ReactNode } & (
  | { to: LinkProps["to"]; onClick?: LinkProps["onClick"]; disabled?: never }
  | {
      to?: never;
      onClick: MouseEventHandler<HTMLButtonElement>;
      disabled?: boolean;
    }
);

/** Shared document back-navigation row, including guarded editor navigation. */
export function DocumentBackNavigation(props: BackNavigationProps) {
  return (
    <nav className="document-navigation" aria-label="Document navigation">
      {props.to !== undefined ? (
        <Link className="back-link" to={props.to} onClick={props.onClick}>
          {props.children}
        </Link>
      ) : (
        <button
          type="button"
          className="back-link link-button"
          disabled={props.disabled}
          onClick={props.onClick}
        >
          {props.children}
        </button>
      )}
    </nav>
  );
}
