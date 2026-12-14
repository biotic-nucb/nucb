import { isWorkspaceSurface, workspacePath } from "./workspace.js";
import type { ProblemData } from "@nucb/contracts";

const base = import.meta.env.VITE_API_URL ?? "http://localhost:3000/api/v1";
const protocolBase = base.replace(/\/api\/v1\/?$/, "").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: ProblemData | null,
  ) {
    super(body?.detail ?? body?.title ?? `Request failed (${status})`);
    this.name = "ApiError";
  }
}

export function apiUrl(path: string) {
  if (isWorkspaceSurface()) {
    const url = new URL(
      `${window.location.origin}${import.meta.env.BASE_URL}api/v1${workspacePath(path)}`,
    );
    const grant = new URLSearchParams(window.location.search).get("grant");
    if (grant) url.searchParams.set("grant", grant);
    return url.toString();
  }
  return `${base}${path}`;
}

export function protocolUrl(path: string) {
  return `${protocolBase}${path}`;
}

export function mcpUrl(apiBase = base) {
  const origin =
    typeof window === "undefined" ? "http://localhost" : window.location.origin;
  const url = new URL(apiBase, origin);
  const prefix = url.pathname.replace(/\/api\/v1\/?$/, "").replace(/\/$/, "");
  url.pathname = `${prefix}/mcp`;
  url.search = "";
  url.hash = "";
  return url.toString();
}

export async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (
    options.body &&
    !headers.has("content-type") &&
    !(typeof FormData !== "undefined" && options.body instanceof FormData)
  ) {
    headers.set("content-type", "application/json");
  }
  const response = await fetch(apiUrl(path), {
    ...options,
    headers,
    credentials: "include",
  });
  if (!response.ok) {
    const body = (await response
      .json()
      .catch(() => null)) as ProblemData | null;
    throw new ApiError(response.status, body);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function protocolApi<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (
    options.body &&
    !headers.has("content-type") &&
    !(typeof FormData !== "undefined" && options.body instanceof FormData)
  )
    headers.set("content-type", "application/json");
  const response = await fetch(protocolUrl(path), {
    ...options,
    headers,
    credentials: "include",
  });
  if (!response.ok) {
    const body = (await response
      .json()
      .catch(() => null)) as ProblemData | null;
    throw new ApiError(response.status, body);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function uploadAsset<T>(file: File, stagingDocumentId?: string) {
  const body = new FormData();
  body.append("file", file, file.name);
  if (stagingDocumentId) body.append("stagingDocumentId", stagingDocumentId);
  return api<T>("/assets", { method: "POST", body });
}

export async function uploadEditAsset<T>(editGuid: string, file: File) {
  const body = new FormData();
  body.append("file", file, file.name);
  return protocolApi<T>(`/proposal-edits/${editGuid}/assets`, {
    method: "POST",
    body,
  });
}

export async function uploadDocumentAsset<T>(docGuid: string, file: File) {
  const body = new FormData();
  body.append("file", file, file.name);
  return protocolApi<T>(`/documents/${docGuid}/assets`, {
    method: "POST",
    body,
  });
}
