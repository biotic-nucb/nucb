import { EMAIL_VERIFICATION_REQUIRED } from "./verification.js";

export const MCP_SCOPES = [
  "drafts:read",
  "proposals:create",
  "documents:read",
  "comments:create",
] as const;

export type Principal = {
  userId: string;
  displayName: string;
  channel: "web" | "mcp" | "draft-workspace";
  workspace?: { draftId: string; grantId: string; sessionId: string };
  scopes: Set<string>;
  clientGrantId?: string;
  clientName?: string;
};

export type WebIdentity = Principal & {
  channel: "web";
  email: string;
  emailVerified: boolean;
  sessionId: string;
};

const webIdentities = new WeakMap<object, WebIdentity>();

export const fail = (
  code: string,
  message: string,
  statusCode: number,
  extra: Record<string, unknown> = {},
) => Object.assign(new Error(message), { code, statusCode, ...extra });

export function attachWebIdentity(request: object, identity: WebIdentity) {
  webIdentities.set(request, identity);
}

export function optionalWebIdentity(request: object) {
  return webIdentities.get(request);
}

export function webPrincipal(request: object): Principal {
  const identity = optionalWebIdentity(request);
  if (!identity)
    throw fail("AUTHENTICATION_REQUIRED", "Sign in to continue", 401);
  if (EMAIL_VERIFICATION_REQUIRED && !identity.emailVerified)
    throw fail(
      "EMAIL_VERIFICATION_REQUIRED",
      "Verify your email address to continue",
      403,
    );
  return identity;
}

export function requireScope(principal: Principal, scope: string) {
  if (!principal.scopes.has(scope))
    throw fail("INSUFFICIENT_SCOPE", `The ${scope} scope is required`, 403);
}
