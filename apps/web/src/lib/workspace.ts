/** Workspace pages deliberately have no account routes or account credentials. */
export const isWorkspaceSurface = () =>
  typeof window !== "undefined" &&
  (import.meta.env.VITE_WORKSPACE_MODE === "true" ||
    /\/workspace(?:\/|$)/.test(window.location.pathname));

export function workspacePath(path: string) {
  const match = /^\/editorial-drafts\/(draft_[A-Z1-9]+)\/preview(.*)$/.exec(
    path,
  );
  if (match)
    return `/workspace/${match[1]}${match[2] ? (match[2] === "/save" ? "/prepare" : match[2]) : "/preview"}`;
  if (path.startsWith("/workspace/") || path.startsWith("/viewers"))
    return path;
  throw new Error("This operation is unavailable in the draft workspace");
}
