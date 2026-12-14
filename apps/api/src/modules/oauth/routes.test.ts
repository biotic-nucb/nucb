import { afterEach, describe, expect, it, vi } from "vitest";
import formbody from "@fastify/formbody";
import Fastify from "fastify";
import { prisma } from "@nucb/database";
import { attachWebIdentity, MCP_SCOPES } from "../../auth/principal.js";
import {
  oauthRoutes,
  OAUTH_ACCESS_TOKEN_TTL_SECONDS,
  pkceChallenge,
  protectedResourceMetadataUrl,
  requestedScopes,
  validRedirect,
} from "./routes.js";

const authenticatedApp = () => {
  const app = Fastify();
  app.addHook("onRequest", async (request) => {
    request.headers.cookie ??= "nucb_session=test-session";
    attachWebIdentity(request, {
      userId: "00000000-0000-4000-8000-000000000001",
      displayName: "Demoauthor",
      email: "demoauthor@example.com",
      emailVerified: true,
      sessionId: "10000000-0000-4000-8000-000000000001",
      channel: "web",
      scopes: new Set(),
    });
  });
  app.register(formbody);
  app.register(oauthRoutes);
  return app;
};

describe("OAuth security helpers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("implements the RFC 7636 S256 challenge", () => {
    expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("issues OAuth access tokens that last one day", () => {
    expect(OAUTH_ACCESS_TOKEN_TTL_SECONDS).toBe(24 * 60 * 60);
  });

  it("allows HTTPS and loopback redirects but rejects arbitrary HTTP", () => {
    expect(validRedirect("https://client.example/callback")).toBe(true);
    expect(validRedirect("http://127.0.0.1:3210/callback")).toBe(true);
    expect(validRedirect("http://localhost:3210/callback")).toBe(true);
    expect(validRedirect("http://client.example/callback")).toBe(false);
  });

  it.each([
    "https://*.client.example/callback",
    "https://client.example;form-action/callback",
    "https://client.example,other.example/callback",
    "https://user:password@client.example/callback",
    "https://client.example/callback#fragment",
    "javascript:alert(1)",
  ])("rejects unsafe callback URI %s", (redirectUri) => {
    expect(validRedirect(redirectUri)).toBe(false);
  });

  it("rejects any scope outside the editorial bundle", () => {
    expect(requestedScopes("drafts:read proposals:create")).toEqual([
      "drafts:read",
      "proposals:create",
    ]);
    expect(requestedScopes("documents:read")).toEqual(["documents:read"]);
    expect(() => requestedScopes("drafts:read documents:write")).toThrow(
      "Unsupported OAuth scope",
    );
  });

  it("uses the supported editorial scopes when a client omits scope", () => {
    expect(requestedScopes()).toEqual(MCP_SCOPES);
  });

  it("uses the RFC 9728 path-aware metadata location", () => {
    vi.stubEnv("API_PUBLIC_URL", "https://nucb.example/prototype-path");
    expect(protectedResourceMetadataUrl()).toBe(
      "https://nucb.example/.well-known/oauth-protected-resource/prototype-path/mcp",
    );
  });

  it("posts consent to the same prefixed deployment used by OAuth discovery", async () => {
    const issuer = "https://nucb.example/prototype-path";
    vi.stubEnv("API_PUBLIC_URL", issuer);
    vi.spyOn(prisma.mcpOAuthClient, "findUnique").mockResolvedValue({
      id: "test-client",
      name: "Test client",
      redirectUris: ["https://client.example/callback"],
      createdAt: new Date(),
    });
    const app = authenticatedApp();
    try {
      const metadata = await app.inject(
        "/.well-known/oauth-authorization-server",
      );
      const query = new URLSearchParams({
        response_type: "code",
        client_id: "test-client",
        redirect_uri: "https://client.example/callback",
        code_challenge: "a".repeat(43),
        code_challenge_method: "S256",
        scope: "drafts:read",
        resource: `${issuer}/mcp`,
      });
      const consent = await app.inject(`/oauth/authorize?${query}`);
      expect(consent.statusCode).toBe(200);
      expect(consent.body).toContain(
        `action="${metadata.json().authorization_endpoint}"`,
      );
    } finally {
      await app.close();
    }
  });

  it.each([
    ["https://claude.ai/api/mcp/auth_callback", "https://claude.ai"],
    [
      "https://another-client.example:8443/oauth/callback?state=one%3Btwo",
      "https://another-client.example:8443",
    ],
    ["http://localhost:51066/callback", "http://localhost:51066"],
    ["http://127.0.0.1:64901/callback", "http://127.0.0.1:64901"],
  ])(
    "allows only the selected callback origin for %s",
    async (redirectUri, origin) => {
      vi.spyOn(prisma.mcpOAuthClient, "findUnique").mockResolvedValue({
        id: "test-client",
        name: "Test client",
        redirectUris: [redirectUri, "https://unused.example/callback"],
        createdAt: new Date(),
      });
      const app = authenticatedApp();
      try {
        const query = new URLSearchParams({
          response_type: "code",
          client_id: "test-client",
          redirect_uri: redirectUri,
          code_challenge: "a".repeat(43),
          code_challenge_method: "S256",
        });
        const consent = await app.inject(`/oauth/authorize?${query}`);
        expect(consent.statusCode).toBe(200);
        const policy = String(consent.headers["content-security-policy"]);
        expect(policy.split("; ")).toContain(`form-action 'self' ${origin}`);
        expect(policy).not.toContain("unused.example");
        expect(policy).toContain("default-src 'none'");
        expect(policy).toContain("frame-ancestors 'none'");
        expect(consent.headers["cache-control"]).toBe("no-store");

        query.set("redirect_uri", "https://unregistered.example/callback");
        const rejected = await app.inject(`/oauth/authorize?${query}`);
        expect(rejected.statusCode).toBe(400);
        expect(rejected.headers["content-security-policy"]).toBeUndefined();
      } finally {
        await app.close();
      }
    },
  );

  it.each(["authorize", "deny"])(
    "handles %s using the session-bound CSRF token",
    async (decision) => {
      const client = {
        id: "test-client",
        name: "Claude Code",
        redirectUris: ["http://localhost:51066/callback"],
        createdAt: new Date(),
      };
      vi.spyOn(prisma.mcpOAuthClient, "findUnique").mockResolvedValue(client);
      const transaction = vi
        .spyOn(prisma, "$transaction")
        .mockResolvedValue(undefined as never);
      const app = authenticatedApp();
      try {
        const fields = {
          response_type: "code",
          client_id: client.id,
          redirect_uri: client.redirectUris[0]!,
          code_challenge: "a".repeat(43),
          code_challenge_method: "S256",
          scope: "drafts:read proposals:create",
          resource: "http://localhost:3000/mcp",
          state: "client-state",
        };
        const consent = await app.inject({
          method: "GET",
          url: `/oauth/authorize?${new URLSearchParams(fields)}`,
          headers: { cookie: "nucb_session=test-session" },
        });
        expect(consent.statusCode).toBe(200);
        const csrfToken = /name="csrf_token" value="([^"]+)"/.exec(
          consent.body,
        )?.[1];
        expect(csrfToken).toBeTruthy();

        const post = (overrides: Record<string, string> = {}) =>
          app.inject({
            method: "POST",
            url: "/oauth/authorize",
            headers: {
              "content-type": "application/x-www-form-urlencoded",
              cookie: "nucb_session=test-session",
              origin: "null",
              "sec-fetch-site": "cross-site",
            },
            payload: new URLSearchParams({
              ...fields,
              csrf_token: csrfToken!,
              decision,
              ...overrides,
            }).toString(),
          });

        // Even another registered callback cannot replace the consented URI.
        client.redirectUris.push("https://other.example/callback");
        const tampered = await post({ redirect_uri: client.redirectUris[1]! });
        expect(tampered.statusCode).toBe(403);
        expect(tampered.headers.location).toBeUndefined();
        expect(transaction).not.toHaveBeenCalled();

        const approved = await post();
        expect(approved.statusCode).toBe(302);
        expect(approved.headers["cache-control"]).toBe("no-store");
        const callback = new URL(approved.headers.location!);
        expect(`${callback.origin}${callback.pathname}`).toBe(
          client.redirectUris[0],
        );
        if (decision === "authorize") {
          expect(callback.searchParams.get("code")).toBeTruthy();
          expect(transaction).toHaveBeenCalledOnce();
        } else {
          expect(callback.searchParams.get("error")).toBe("access_denied");
          expect(callback.searchParams.has("code")).toBe(false);
          expect(transaction).not.toHaveBeenCalled();
        }
        expect(callback.searchParams.get("state")).toBe(fields.state);
        expect(callback.searchParams.get("iss")).toBe("http://localhost:3000");
      } finally {
        await app.close();
      }
    },
  );

  it("shows consent when an OAuth client omits scope", async () => {
    vi.spyOn(prisma.mcpOAuthClient, "findUnique").mockResolvedValue({
      id: "test-client",
      name: "Test client",
      redirectUris: ["https://client.example/callback"],
      createdAt: new Date(),
    });
    const app = authenticatedApp();
    try {
      const query = new URLSearchParams({
        response_type: "code",
        client_id: "test-client",
        redirect_uri: "https://client.example/callback",
        code_challenge: "a".repeat(43),
        code_challenge_method: "S256",
      });
      const consent = await app.inject(`/oauth/authorize?${query}`);
      expect(consent.statusCode).toBe(200);
      expect(consent.body).toContain("drafts:read");
      expect(consent.body).toContain("proposals:create");
      expect(consent.body).toContain("documents:read");
    } finally {
      await app.close();
    }
  });

  it("recovers a locally issued client ID after a development database reset", async () => {
    const client = {
      id: "nucb_saved-by-claude",
      name: "Recovered local MCP client",
      redirectUris: ["http://localhost:64901/callback"],
      createdAt: new Date(),
    };
    vi.spyOn(prisma.mcpOAuthClient, "findUnique").mockResolvedValue(null);
    const create = vi
      .spyOn(prisma.mcpOAuthClient, "create")
      .mockResolvedValue(client);
    const app = authenticatedApp();
    try {
      const query = new URLSearchParams({
        response_type: "code",
        client_id: client.id,
        redirect_uri: client.redirectUris[0]!,
        code_challenge: "a".repeat(43),
        code_challenge_method: "S256",
      });
      const consent = await app.inject(`/oauth/authorize?${query}`);
      expect(consent.statusCode).toBe(200);
      expect(create).toHaveBeenCalledWith({
        data: {
          id: client.id,
          name: client.name,
          redirectUris: client.redirectUris,
        },
      });
    } finally {
      await app.close();
    }
  });
});
