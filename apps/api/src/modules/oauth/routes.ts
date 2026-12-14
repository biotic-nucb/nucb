import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { isIP } from "node:net";
import type { FastifyInstance } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import { prisma } from "@nucb/database";
import {
  fail,
  MCP_SCOPES,
  optionalWebIdentity,
  webPrincipal,
} from "../../auth/principal.js";
import { EMAIL_VERIFICATION_REQUIRED } from "../../auth/verification.js";
import { rawSessionToken } from "../../auth/session.js";
import { sha256 } from "../editorial/service.js";

const opaque = (bytes = 32) => randomBytes(bytes).toString("base64url");
const apiOrigin = () =>
  (
    process.env.API_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 3000}`
  ).replace(/\/$/, "");
const resource = () => `${apiOrigin()}/mcp`;
const issuer = () => apiOrigin();
const webBase = () =>
  (process.env.WEB_ORIGIN ?? apiOrigin()).replace(/\/$/, "");
export const OAUTH_ACCESS_TOKEN_TTL_SECONDS = 24 * 60 * 60;
const OAUTH_ACCESS_TOKEN_TTL_MS = OAUTH_ACCESS_TOKEN_TTL_SECONDS * 1000;
// A grant outlives its access tokens: clients renew with a refresh token until
// the grant expires or the user revokes it, then must ask for consent again.
export const OAUTH_GRANT_TTL_SECONDS = 30 * 24 * 60 * 60;
const OAUTH_GRANT_TTL_MS = OAUTH_GRANT_TTL_SECONDS * 1000;
export const protectedResourceMetadataUrl = () => {
  const url = new URL(resource());
  return new URL(
    `/.well-known/oauth-protected-resource${url.pathname}`,
    url.origin,
  ).toString();
};
const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[char]!,
  );

const AuthorizeQuery = Type.Object({
  response_type: Type.Literal("code"),
  client_id: Type.String({ minLength: 1, maxLength: 2000 }),
  redirect_uri: Type.String({ minLength: 1, maxLength: 2000 }),
  code_challenge: Type.String({ minLength: 43, maxLength: 128 }),
  code_challenge_method: Type.Literal("S256"),
  scope: Type.Optional(Type.String({ minLength: 1, maxLength: 1000 })),
  resource: Type.Optional(Type.String({ minLength: 1, maxLength: 2000 })),
  state: Type.Optional(Type.String({ maxLength: 2000 })),
});
const AuthorizeBody = Type.Intersect([
  AuthorizeQuery,
  Type.Object({
    csrf_token: Type.String({ minLength: 43, maxLength: 43 }),
    decision: Type.Union([Type.Literal("authorize"), Type.Literal("deny")]),
  }),
]);
type AuthorizationFields = Static<typeof AuthorizeQuery>;

function authorizationCsrfPayload(fields: AuthorizationFields) {
  return JSON.stringify([
    fields.response_type,
    fields.client_id,
    fields.redirect_uri,
    fields.code_challenge,
    fields.code_challenge_method,
    fields.scope ?? "",
    fields.resource ?? "",
    fields.state ?? "",
  ]);
}

function authorizationCsrfToken(
  sessionToken: string,
  fields: AuthorizationFields,
) {
  return createHmac("sha256", sessionToken)
    .update(authorizationCsrfPayload(fields))
    .digest("base64url");
}

function validAuthorizationCsrfToken(
  sessionToken: string,
  fields: AuthorizationFields,
  candidate: string,
) {
  const expected = Buffer.from(authorizationCsrfToken(sessionToken, fields));
  const provided = Buffer.from(candidate);
  return (
    provided.length === expected.length && timingSafeEqual(provided, expected)
  );
}
const AuthorizationCodeTokenBody = Type.Object({
  grant_type: Type.Literal("authorization_code"),
  code: Type.String({ minLength: 20, maxLength: 500 }),
  client_id: Type.String({ minLength: 1, maxLength: 2000 }),
  redirect_uri: Type.String({ minLength: 1, maxLength: 2000 }),
  code_verifier: Type.String({ minLength: 43, maxLength: 128 }),
  resource: Type.Optional(Type.String({ maxLength: 2000 })),
});
const RefreshTokenBody = Type.Object({
  grant_type: Type.Literal("refresh_token"),
  refresh_token: Type.String({ minLength: 20, maxLength: 500 }),
  client_id: Type.Optional(Type.String({ minLength: 1, maxLength: 2000 })),
  scope: Type.Optional(Type.String({ maxLength: 1000 })),
  resource: Type.Optional(Type.String({ maxLength: 2000 })),
});
const TokenBody = Type.Union([AuthorizationCodeTokenBody, RefreshTokenBody]);
const RegistrationBody = Type.Object({
  client_name: Type.String({ minLength: 1, maxLength: 200 }),
  redirect_uris: Type.Array(Type.String({ maxLength: 2000 }), {
    minItems: 1,
    maxItems: 10,
  }),
});

export function validRedirect(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    // Callback origins become CSP host sources. Reject delimiters and wildcard
    // hosts so one registered URL cannot broaden or inject policy directives.
    !/[;,*]/.test(url.hostname) &&
    !url.username &&
    !url.password &&
    !url.hash &&
    (url.protocol === "https:" ||
      (url.protocol === "http:" &&
        (url.hostname === "127.0.0.1" || url.hostname === "localhost")))
  );
}

async function resolveClient(clientId: string, redirectUri?: string) {
  const stored = await prisma.mcpOAuthClient.findUnique({
    where: { id: clientId },
  });
  if (stored) return stored;
  // Claude Code retains dynamically registered public-client IDs locally. In
  // development, its database may be reset while that local configuration is
  // retained. Recover only our own IDs and only with the loopback redirect that
  // public dynamic registration already permits.
  if (clientId.startsWith("nucb_") && redirectUri && validRedirect(redirectUri))
    return prisma.mcpOAuthClient.create({
      data: {
        id: clientId,
        name: "Recovered local MCP client",
        redirectUris: [redirectUri],
      },
    });
  let url: URL;
  try {
    url = new URL(clientId);
  } catch {
    throw fail("INVALID_CLIENT", "Unknown OAuth client", 400);
  }
  if (url.protocol !== "https:")
    throw fail("INVALID_CLIENT", "Client metadata must use HTTPS", 400);
  if (
    isIP(url.hostname) !== 0 ||
    url.hostname === "localhost" ||
    url.hostname.endsWith(".local")
  )
    throw fail("INVALID_CLIENT", "Client metadata host is not allowed", 400);
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok)
    throw fail("INVALID_CLIENT", "Client metadata could not be verified", 400);
  const metadata = (await response.json()) as {
    client_name?: unknown;
    redirect_uris?: unknown;
  };
  if (
    typeof metadata.client_name !== "string" ||
    !Array.isArray(metadata.redirect_uris) ||
    !metadata.redirect_uris.every(
      (entry) => typeof entry === "string" && validRedirect(entry),
    )
  )
    throw fail("INVALID_CLIENT", "Invalid client metadata document", 400);
  return prisma.mcpOAuthClient.create({
    data: {
      id: clientId,
      name: metadata.client_name.slice(0, 200),
      redirectUris: metadata.redirect_uris,
    },
  });
}

export function requestedScopes(value?: string) {
  const scopes = value
    ? [...new Set(value.split(/\s+/).filter(Boolean))]
    : [...MCP_SCOPES];
  if (
    !scopes.length ||
    scopes.some((scope) => !MCP_SCOPES.includes(scope as never))
  )
    throw fail("INVALID_SCOPE", "Unsupported OAuth scope", 400);
  return scopes;
}

function requestedResource(value?: string) {
  const requested = value ?? resource();
  if (requested !== resource())
    throw fail("INVALID_TARGET", "Invalid MCP resource", 400);
  return requested;
}

export const pkceChallenge = (verifier: string) =>
  createHash("sha256").update(verifier).digest("base64url");

function redirectWith(
  redirectUri: string,
  params: Record<string, string | undefined>,
) {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params))
    if (value !== undefined) url.searchParams.set(key, value);
  return url.toString();
}

function authorizationMetadata() {
  return {
    issuer: issuer(),
    authorization_endpoint: `${issuer()}/oauth/authorize`,
    token_endpoint: `${issuer()}/oauth/token`,
    revocation_endpoint: `${issuer()}/oauth/revoke`,
    registration_endpoint: `${issuer()}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [...MCP_SCOPES],
    authorization_response_iss_parameter_supported: true,
  };
}

export async function oauthRoutes(app: FastifyInstance) {
  app.get("/.well-known/oauth-protected-resource/mcp", async () => ({
    resource: resource(),
    authorization_servers: [issuer()],
    scopes_supported: [...MCP_SCOPES],
    bearer_methods_supported: ["header"],
  }));
  app.get("/.well-known/oauth-authorization-server", async () =>
    authorizationMetadata(),
  );

  app.post<{ Body: Static<typeof RegistrationBody> }>(
    "/oauth/register",
    { schema: { body: RegistrationBody } },
    async (request, reply) => {
      if (!request.body.redirect_uris.every(validRedirect))
        throw fail("INVALID_REDIRECT_URI", "Invalid client redirect URI", 400);
      const id = `nucb_${opaque(18)}`;
      await prisma.mcpOAuthClient.create({
        data: {
          id,
          name: request.body.client_name,
          redirectUris: request.body.redirect_uris,
        },
      });
      reply.code(201);
      return {
        client_id: id,
        client_name: request.body.client_name,
        redirect_uris: request.body.redirect_uris,
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      };
    },
  );

  app.get<{ Querystring: Static<typeof AuthorizeQuery> }>(
    "/oauth/authorize",
    { schema: { querystring: AuthorizeQuery } },
    async (request, reply) => {
      const identity = optionalWebIdentity(request);
      const sessionToken = rawSessionToken(request);
      if (!identity || !sessionToken) {
        const returnTo = `${issuer()}${request.url}`;
        return reply.redirect(
          `${webBase()}/login?returnTo=${encodeURIComponent(returnTo)}`,
        );
      }
      if (EMAIL_VERIFICATION_REQUIRED && !identity.emailVerified)
        return reply.redirect(`${webBase()}/verify-email`);
      const client = await resolveClient(
        request.query.client_id,
        request.query.redirect_uri,
      );
      if (
        !validRedirect(request.query.redirect_uri) ||
        !(client.redirectUris as string[]).includes(request.query.redirect_uri)
      )
        throw fail(
          "INVALID_REDIRECT_URI",
          "Redirect URI is not registered",
          400,
        );
      requestedScopes(request.query.scope);
      requestedResource(request.query.resource);
      // Browsers can apply form-action to redirects following a form POST.
      // Allow this validated callback only, including its loopback port.
      // The consent page needs inline styles, but no scripts or other resources.
      reply.header(
        "content-security-policy",
        `default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' ${new URL(request.query.redirect_uri).origin}`,
      );
      reply.header("cache-control", "no-store");
      const hidden = [
        ...Object.entries(request.query),
        [
          "csrf_token",
          authorizationCsrfToken(sessionToken, request.query),
        ] as const,
      ]
        .map(
          ([key, value]) =>
            `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(String(value))}">`,
        )
        .join("");
      const scopeItems = requestedScopes(request.query.scope)
        .map((scope) => `<li><code>${escapeHtml(scope)}</code></li>`)
        .join("");
      reply.type("text/html; charset=utf-8").send(`<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Authorize NucleusB</title>
<style>body{font:16px system-ui;max-width:680px;margin:3rem auto;padding:0 1rem;color:#183126}main{border:1px solid #ccd9d0;border-radius:16px;padding:2rem}button{padding:.75rem 1rem;margin-right:.5rem}select{padding:.5rem}</style></head>
<body><main><p>NucleusB authorization</p><h1>Connect ${escapeHtml(client.name)}?</h1>
<p>This client will access <code>${escapeHtml(resource())}</code> for up to 30 days, until you revoke it, as <strong>${escapeHtml(identity.displayName)}</strong>.</p>
<ul>${scopeItems}</ul><p>Every connected client can search and read published documents. With drafts:read and proposals:create it can read draft document images, upload immutable reviewable media, and submit drafts for review. With documents:read it can read published comments. With both documents:read and comments:create it can also add comments immediately to any published document, including style guides, under your identity. It cannot publish document content or assets.</p>
<form method="post" action="${escapeHtml(`${issuer()}/oauth/authorize`)}">${hidden}<p><button name="decision" value="authorize">Authorize</button><button name="decision" value="deny">Deny</button></p></form>
</main></body></html>`);
    },
  );

  app.post<{ Body: Static<typeof AuthorizeBody> }>(
    "/oauth/authorize",
    { schema: { body: AuthorizeBody } },
    async (request, reply) => {
      const principal = webPrincipal(request);
      const sessionToken = rawSessionToken(request);
      if (
        !sessionToken ||
        !validAuthorizationCsrfToken(
          sessionToken,
          request.body,
          request.body.csrf_token,
        )
      )
        throw fail(
          "INVALID_CSRF_TOKEN",
          "Authorization form expired; start authentication again",
          403,
        );
      const client = await resolveClient(
        request.body.client_id,
        request.body.redirect_uri,
      );
      if (
        !validRedirect(request.body.redirect_uri) ||
        !(client.redirectUris as string[]).includes(request.body.redirect_uri)
      )
        throw fail(
          "INVALID_REDIRECT_URI",
          "Redirect URI is not registered",
          400,
        );
      requestedResource(request.body.resource);
      reply.header("cache-control", "no-store");
      if (request.body.decision === "deny")
        return reply.redirect(
          redirectWith(request.body.redirect_uri, {
            error: "access_denied",
            state: request.body.state,
            iss: issuer(),
          }),
        );
      const scopes = requestedScopes(request.body.scope);
      const rawCode = opaque();
      const now = new Date();
      const grantExpiresAt = new Date(now.getTime() + OAUTH_GRANT_TTL_MS);
      await prisma.$transaction(async (tx) => {
        const grant = await tx.mcpClientGrant.create({
          data: {
            userId: principal.userId,
            clientId: client.id,
            clientName: client.name,
            scopes,
            resource: resource(),
            expiresAt: grantExpiresAt,
          },
        });
        await tx.oAuthAuthorizationCode.create({
          data: {
            codeHash: sha256(rawCode),
            userId: principal.userId,
            clientId: client.id,
            grantId: grant.id,
            redirectUri: request.body.redirect_uri,
            scopes,
            resource: resource(),
            codeChallenge: request.body.code_challenge,
            codeChallengeMethod: "S256",
            expiresAt: new Date(now.getTime() + 5 * 60 * 1000),
          },
        });
      });
      request.log.info(
        { userId: principal.userId, clientId: client.id },
        "MCP authorization approved",
      );
      return reply.redirect(
        redirectWith(request.body.redirect_uri, {
          code: rawCode,
          state: request.body.state,
          iss: issuer(),
        }),
      );
    },
  );

  app.post<{ Body: Static<typeof TokenBody> }>(
    "/oauth/token",
    { schema: { body: TokenBody } },
    async (request, reply) => {
      const body = request.body;
      const result =
        body.grant_type === "refresh_token"
          ? await refreshTokenGrant(body)
          : await authorizationCodeGrant(body);
      reply.header("cache-control", "no-store");
      return {
        access_token: result.accessToken,
        token_type: "Bearer",
        expires_in: Math.max(
          0,
          Math.floor((result.expiresAt.getTime() - Date.now()) / 1000),
        ),
        refresh_token: result.refreshToken,
        scope: result.scopes.join(" "),
      };
    },
  );

  app.post<{ Body: { token?: string } }>(
    "/oauth/revoke",
    async (request, reply) => {
      if (request.body.token) {
        const tokenHash = sha256(request.body.token);
        const token =
          (await prisma.oAuthAccessToken.findUnique({
            where: { tokenHash },
          })) ??
          (await prisma.oAuthRefreshToken.findUnique({ where: { tokenHash } }));
        if (token)
          await prisma.$transaction((tx) => revokeGrant(tx, token.grantId));
      }
      reply.code(200).send();
    },
  );
}

type Transaction = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export async function revokeGrant(tx: Transaction, grantId: string) {
  const revokedAt = new Date();
  await tx.oAuthAccessToken.updateMany({
    where: { grantId, revokedAt: null },
    data: { revokedAt },
  });
  await tx.oAuthRefreshToken.updateMany({
    where: { grantId, revokedAt: null },
    data: { revokedAt },
  });
  await tx.draftWorkspaceGrant.updateMany({
    where: { mcpClientGrantId: grantId, revokedAt: null },
    data: { revokedAt },
  });
  return tx.mcpClientGrant.updateMany({
    where: { id: grantId, revokedAt: null },
    data: { revokedAt },
  });
}

async function issueTokens(
  tx: Transaction,
  grant: { id: string; resource: string; expiresAt: Date },
  scopes: string[],
) {
  const accessToken = opaque();
  const refreshToken = opaque();
  const expiresAt = new Date(
    Math.min(Date.now() + OAUTH_ACCESS_TOKEN_TTL_MS, grant.expiresAt.getTime()),
  );
  await tx.oAuthAccessToken.create({
    data: {
      tokenHash: sha256(accessToken),
      grantId: grant.id,
      resource: grant.resource,
      scopes: scopes as never,
      expiresAt,
    },
  });
  await tx.oAuthRefreshToken.create({
    data: {
      tokenHash: sha256(refreshToken),
      grantId: grant.id,
      expiresAt: grant.expiresAt,
    },
  });
  return { accessToken, refreshToken, expiresAt, scopes };
}

function authorizationCodeGrant(
  body: Static<typeof AuthorizationCodeTokenBody>,
) {
  return prisma.$transaction(async (tx) => {
    const code = await tx.oAuthAuthorizationCode.findUnique({
      where: { codeHash: sha256(body.code) },
      include: { grant: { include: { user: true } } },
    });
    const verifierHash = pkceChallenge(body.code_verifier);
    if (
      !code ||
      code.usedAt ||
      code.expiresAt <= new Date() ||
      code.clientId !== body.client_id ||
      code.redirectUri !== body.redirect_uri ||
      code.resource !== (body.resource ?? resource()) ||
      code.codeChallengeMethod !== "S256" ||
      code.codeChallenge !== verifierHash ||
      code.grant.revokedAt ||
      code.grant.user.disabledAt ||
      code.grant.expiresAt <= new Date()
    )
      throw fail("INVALID_GRANT", "Invalid or expired authorization code", 400);
    const consumed = await tx.oAuthAuthorizationCode.updateMany({
      where: { id: code.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (consumed.count !== 1)
      throw fail("INVALID_GRANT", "Authorization code was already used", 400);
    return issueTokens(tx, code.grant, code.scopes as string[]);
  });
}

async function refreshTokenGrant(body: Static<typeof RefreshTokenBody>) {
  const outcome = await prisma.$transaction(async (tx) => {
    const token = await tx.oAuthRefreshToken.findUnique({
      where: { tokenHash: sha256(body.refresh_token) },
      include: { grant: { include: { user: true } } },
    });
    if (
      !token ||
      (body.client_id !== undefined && token.grant.clientId !== body.client_id)
    )
      return { error: "Invalid refresh token" } as const;
    if (token.usedAt) {
      // A rotated token came back: assume it leaked and cut off the grant.
      await revokeGrant(tx, token.grantId);
      return { error: "Refresh token was already used" } as const;
    }
    const now = new Date();
    if (
      token.revokedAt ||
      token.expiresAt <= now ||
      token.grant.revokedAt ||
      token.grant.user.disabledAt ||
      token.grant.expiresAt <= now ||
      (body.resource ?? resource()) !== token.grant.resource
    )
      return { error: "Invalid or expired refresh token" } as const;
    const granted = token.grant.scopes as string[];
    const scopes = body.scope ? requestedScopes(body.scope) : granted;
    if (scopes.some((scope) => !granted.includes(scope)))
      throw fail("INVALID_SCOPE", "Scope exceeds the original grant", 400);
    const consumed = await tx.oAuthRefreshToken.updateMany({
      where: { id: token.id, usedAt: null },
      data: { usedAt: now },
    });
    if (consumed.count !== 1)
      return { error: "Refresh token was already used" } as const;
    return { tokens: await issueTokens(tx, token.grant, scopes) } as const;
  });
  // Reuse revocation must commit, so the failure is raised after the
  // transaction rather than inside it.
  if (!outcome.tokens)
    throw fail("INVALID_GRANT", outcome.error ?? "Invalid refresh token", 400);
  return outcome.tokens;
}

export function mcpResourceUrl() {
  return resource();
}
