import { afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@nucb/database";
import Fastify from "fastify";
import { contentHash } from "../documents/history.js";
import {
  InMemoryTransport,
  type JSONRPCMessage,
} from "@modelcontextprotocol/server";
import type { Principal } from "../../auth/principal.js";
import { mcpRoutes, serverFor } from "./routes.js";

const principal: Principal = {
  userId: "00000000-0000-4000-8000-000000000001",
  displayName: "demoauthor",
  channel: "mcp",
  scopes: new Set(["drafts:read", "proposals:create", "documents:read"]),
  clientGrantId: "00000000-0000-4000-8000-000000000099",
  clientName: "Test client",
};

describe("MCP Draft tool contract", () => {
  it("lists actionable tools and a Draft-only submit schema", async () => {
    const server = serverFor(principal);
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const responses = new Map<unknown, JSONRPCMessage>();
    const waiting = new Map<unknown, (message: JSONRPCMessage) => void>();
    clientTransport.onmessage = (message) => {
      if (!("id" in message)) return;
      const resolve = waiting.get(message.id);
      if (resolve) resolve(message);
      else responses.set(message.id, message);
    };
    await clientTransport.start();
    await server.connect(serverTransport);

    const request = async (id: number, method: string, params = {}) => {
      const result = new Promise<JSONRPCMessage>((resolve) => {
        const available = responses.get(id);
        if (available) resolve(available);
        else waiting.set(id, resolve);
      });
      await clientTransport.send({ jsonrpc: "2.0", id, method, params });
      return result;
    };

    const initializeResponse = await request(1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "contract-test", version: "1.0.0" },
    });
    for (const phrase of [
      "call draft_open first",
      "Available types for new documents: component, definition, document_spec",
      "existing documents of every type can still be read and edited",
      "a separate summary document is not required",
      "Read authoringGuide.contentUrl before writing",
      "draft_submit_change with only draftGuid",
      "Submitting never publishes anything",
      "a fetch without that header receives 401",
      "never publish, propose, or accept anything yourself",
      "Never overwrite the user's edits",
      'documents_search({"query":"pops","documentType":"definition"})',
      'documents_search({"query":"Gemini","documentType":"component"})',
      "pass it as cursor with the same query and filters",
      "curl --fail-with-body --silent --show-error",
      "Neither tool returns the full Markdown body in MCP JSON",
      "Use the returned url in Markdown links",
      "including existing grants without documents:read",
      "No additional scope or reauthorization is needed",
      "existing grants are not automatically upgraded",
      "sandbox blocks a read-only HTTP document or binary asset download",
      "normal permission or approval mechanism",
      "retry the same",
      "Keep the same HTTP method and required authentication",
      "If permission is denied",
      "For other network, transport, or protocol failures",
      "stop the affected workflow and report the error to the user",
      "do not claim success or blindly repeat the write",
      "Do not use browser automation or the web UI",
      "or bypass the MCP/HTTP protocol",
      "whenever you resume an existing draft after any user message",
      "Compare workspaceRevision, document revisions/ETags, and feedbackSequence",
      "Report accomplishments, progress, explanations, and questions in the conversation",
      "do not drive the IAB",
      "proactively open that exact URL in a visible in-app browser (IAB)",
      "Do not wait for the user to request the preview or ask for confirmation",
      "show that tab without reloading or replacing it",
      "If no IAB is available, give the user a clickable workspaceUrl in chat",
      "Never open reviewUrl or previewUrl in the IAB",
      "Show this publication URL as copyable plain text in inline code",
      "they do not need to copy their feedback into chat",
    ])
      expect(initializeResponse).toHaveProperty(
        "result.instructions",
        expect.stringContaining(phrase),
      );
    expect(initializeResponse).toHaveProperty(
      "result.instructions",
      expect.not.stringMatching(/Component Summaries|component_summary/),
    );
    await clientTransport.send({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    const response = await request(2, "tools/list");
    expect(response).toHaveProperty("result.tools");
    const tools = (
      response as unknown as {
        result: {
          tools: Array<{
            name: string;
            title: string;
            description: string;
            annotations?: Record<string, boolean>;
            inputSchema: {
              properties: Record<string, { description?: string }>;
            } & Record<string, unknown>;
          }>;
        };
      }
    ).result.tools;
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "document_comment_create",
      "document_comments_read",
      "document_read",
      "documents_search",
      "draft_cancel",
      "draft_create",
      "draft_open",
      "draft_submit_change",
      "viewer_describe",
      "viewers_list",
    ]);
    const open = tools.find((tool) => tool.name === "draft_open")!;
    const create = tools.find((tool) => tool.name === "draft_create")!;
    const submit = tools.find((tool) => tool.name === "draft_submit_change")!;
    const cancel = tools.find((tool) => tool.name === "draft_cancel")!;
    const search = tools.find((tool) => tool.name === "documents_search")!;
    const read = tools.find((tool) => tool.name === "document_read")!;
    const commentCreate = tools.find(
      (tool) => tool.name === "document_comment_create",
    )!;
    const commentsRead = tools.find(
      (tool) => tool.name === "document_comments_read",
    )!;
    expect(commentCreate.inputSchema).toMatchObject({
      additionalProperties: false,
      required: ["docGuid", "body", "baseRevision"],
      properties: { body: { maxLength: 10_000 }, quote: { maxLength: 20_000 } },
    });
    expect(commentCreate.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    });
    expect(commentsRead.annotations).toMatchObject({ readOnlyHint: true });
    expect(commentCreate.description).toContain("comments:create");
    expect(search.annotations).toMatchObject({ readOnlyHint: true });
    expect(search.description).not.toContain("Component Summaries");
    for (const tool of [search, read]) {
      expect(tool.description).toContain("every authenticated MCP connection");
      expect(tool.description).not.toContain("Requires documents:read");
    }
    expect(read.annotations).toMatchObject({ readOnlyHint: true });
    expect(search.inputSchema).toMatchObject({
      additionalProperties: false,
      required: ["query"],
      properties: {
        query: { type: "string", minLength: 1, maxLength: 200 },
        documentType: {
          enum: expect.arrayContaining(["definition", "component_summary"]),
        },
        limit: { minimum: 1, maximum: 50 },
      },
    });
    expect(read.inputSchema).toMatchObject({
      additionalProperties: false,
      required: ["docGuid"],
    });

    expect(open.title).toBe("Open an editorial Draft");
    expect(submit.title).toBe("Submit a draft for the user to review");
    expect(cancel.title).toBe("Cancel an editorial Draft");
    expect(open.description).toContain("Call this first");
    expect(open.description).toContain("acceptAction");
    expect(open.description).toContain("HTTP client");
    expect(open.description).toContain(
      "sandbox blocks a read-only HTTP download",
    );
    expect(open.description).toContain("approval mechanism to request access");
    expect(open.description).toContain("retry the same returned URL");
    expect(open.description).toContain("method and required authentication");
    expect(open.description).toContain(
      "If permission is denied or unavailable",
    );
    expect(open.description).toContain("stop and report the error");
    expect(open.description).toContain(
      "Never blindly repeat a write whose outcome is uncertain",
    );
    for (const tool of [open, submit]) {
      expect(tool.description).toContain(
        "whenever you resume an existing draft after any user message",
      );
      expect(tool.description).toContain("not in document comments");
      expect(tool.description).toContain(
        "only when the user explicitly requests that comment action",
      );
      expect(tool.description).toContain("do not drive the IAB");
      expect(tool.description).toContain(
        "proactively open that exact URL in a visible in-app browser (IAB)",
      );
      expect(tool.description).toContain(
        "Opening/showing the workspace is the only agent browser action allowed",
      );
      expect(tool.description).toContain(
        "Never open reviewUrl or previewUrl in the IAB",
      );
      expect(tool.description).toContain("never as a clickable link");
    }
    expect(open.description).toContain(
      "Only the draft HTTP transfer URLs need the Draft bearer",
    );
    for (const tool of tools) {
      expect(tool.description).not.toMatch(/WebFetch/);
      expect(tool.annotations).toBeDefined();
    }
    expect(open.annotations).toMatchObject({ readOnlyHint: true });
    expect(create.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    });
    expect(create.inputSchema).toMatchObject({
      additionalProperties: false,
      required: ["instructions"],
      properties: {
        documentType: {
          enum: ["component", "definition", "document_spec"],
        },
        instructions: { type: "string", minLength: 1, maxLength: 10_000 },
        docGuid: { type: "string" },
      },
    });
    expect(submit.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
    expect(cancel.annotations).toMatchObject({ destructiveHint: true });
    expect(submit.description).toContain("always allowed");
    expect(submit.description).toContain("never publishes anything");
    expect(submit.description).toContain("previewUrl");
    expect(submit.description).toContain("Publish");
    expect(submit.description).toContain("Propose to owner");
    expect(cancel.description).toContain("only when the user explicitly asks");
    expect(submit.inputSchema).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["draftGuid"],
      properties: { draftGuid: { type: "string" } },
    });
    expect(Object.keys(submit.inputSchema.properties)).toEqual(["draftGuid"]);

    await server.close();
    await clientTransport.close();
  });
});

async function callTool(
  actor: Principal,
  name: string,
  args: Record<string, unknown>,
) {
  const server = serverFor(actor);
  const [client, transport] = InMemoryTransport.createLinkedPair();
  const pending = new Map<unknown, (message: JSONRPCMessage) => void>();
  client.onmessage = (message) => {
    if ("id" in message) pending.get(message.id)?.(message);
  };
  const request = async (
    id: number,
    method: string,
    params: Record<string, unknown>,
  ) => {
    const response = new Promise<JSONRPCMessage>((resolve) =>
      pending.set(id, resolve),
    );
    await client.send({ jsonrpc: "2.0", id, method, params });
    return response;
  };
  await client.start();
  await server.connect(transport);
  try {
    await request(1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "document-test", version: "1.0.0" },
    });
    await client.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    return await request(2, "tools/call", { name, arguments: args });
  } finally {
    await server.close();
    await client.close();
  }
}

describe("MCP draft creation calls", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    { instructions: "Revise a document" },
    { docGuid: "not-a-document", instructions: "Revise a document" },
    {
      documentType: "component",
      docGuid: "doc_F5NKM8R2XA",
      instructions: "Revise a document",
    },
    { documentType: "unknown", instructions: "Write a guide" },
    ...["protocol", "guide", "component_summary"].map((documentType) => ({
      documentType,
      instructions: "Create a new document",
    })),
    { documentType: "component", instructions: "   " },
    { documentType: "component", instructions: "x".repeat(10_001) },
    {
      documentType: "component",
      instructions: "Write a guide",
      assignedTo: "another-user",
    },
    {
      documentType: "component",
      instructions: "Write a guide",
      contentMyst: "# Body",
    },
  ])(
    "rejects invalid creation arguments before database access",
    async (args) => {
      const find = vi.spyOn(prisma.document, "findFirst");
      const transaction = vi.spyOn(prisma, "$transaction");
      const response = await callTool(principal, "draft_create", args);
      expect(response).toHaveProperty("result.isError", true);
      expect(find).not.toHaveBeenCalled();
      expect(transaction).not.toHaveBeenCalled();
    },
  );

  it.each([new Set(["drafts:read"]), new Set(["proposals:create"])])(
    "requires both draft workflow scopes",
    async (scopes) => {
      const find = vi.spyOn(prisma.document, "findFirst");
      const response = await callTool(
        { ...principal, scopes },
        "draft_create",
        {
          documentType: "component",
          instructions: "Write a guide",
        },
      );
      expect(response).toHaveProperty(
        "result.structuredContent.error",
        "INSUFFICIENT_SCOPE",
      );
      expect(find).not.toHaveBeenCalled();
    },
  );

  it("requires an MCP grant before database access", async () => {
    const find = vi.spyOn(prisma.document, "findFirst");
    const response = await callTool(
      { ...principal, clientGrantId: undefined },
      "draft_create",
      {
        documentType: "component",
        instructions: "Write a guide",
      },
    );
    expect(response).toHaveProperty(
      "result.structuredContent.error",
      "MCP_GRANT_REQUIRED",
    );
    expect(find).not.toHaveBeenCalled();
  });

  it("does not create an unusable draft when the style guide is missing", async () => {
    vi.spyOn(prisma, "$queryRaw").mockResolvedValue([]);
    vi.spyOn(prisma.document, "findMany").mockResolvedValue([]);
    const transaction = vi.spyOn(prisma, "$transaction");
    const response = await callTool(principal, "draft_create", {
      documentType: "component",
      instructions: "Write a component",
    });
    expect(response).toHaveProperty(
      "result.structuredContent.error",
      "DOCUMENT_SPECIFICATION_NOT_FOUND",
    );
    expect(transaction).not.toHaveBeenCalled();
  });

  it("does not create an edit draft for a missing or deleted document", async () => {
    vi.spyOn(prisma, "$queryRaw").mockResolvedValue([]);
    const find = vi.spyOn(prisma.document, "findFirst").mockResolvedValue(null);
    const transaction = vi.spyOn(prisma, "$transaction");
    const response = await callTool(principal, "draft_create", {
      docGuid: "doc_F5NKM8R2XA",
      instructions: "Improve this definition",
    });
    expect(response).toHaveProperty(
      "result.structuredContent.error",
      "DOCUMENT_NOT_FOUND",
    );
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "doc_F5NKM8R2XA",
          deletedAt: null,
        }),
      }),
    );
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe("MCP document tool calls", () => {
  afterEach(() => vi.restoreAllMocks());

  const grants = [
    {
      label: "legacy draft-only grant",
      scopes: ["drafts:read", "proposals:create"],
    },
    { label: "grant without scopes", scopes: [] },
    { label: "documents:read grant", scopes: ["documents:read"] },
  ];

  it.each(grants)(
    "returns published search results with a $label",
    async ({ scopes }) => {
      vi.stubEnv("WEB_ORIGIN", "https://nucb.example/prefix/");
      const find = vi.spyOn(prisma.document, "findMany").mockResolvedValue([
        {
          id: "doc_F5NKM8R2XA",
          slug: "pops",
          isPublic: true,
          title: "PoPS",
          documentType: "definition",
          currentRevisionNumber: 2,
          updatedAt: new Date("2026-10-08T12:00:00Z"),
          contentMyst: "# PoPS\n\nPolymerases per second.",
          contentSha256: "",
          createdBy: principal.userId,
          createdAt: new Date(),
          deletedAt: null,
        },
      ]);
      try {
        const response = await callTool(
          { ...principal, scopes: new Set(scopes) },
          "documents_search",
          {
            query: "  pops  ",
            documentType: "definition",
          },
        );
        expect(response).toHaveProperty("result.structuredContent", {
          items: [
            {
              docGuid: "doc_F5NKM8R2XA",
              title: "PoPS",
              documentType: "definition",
              url: "https://nucb.example/prefix/documents/doc_F5NKM8R2XA",
              contentUrl: "http://localhost:3000/documents/doc_F5NKM8R2XA.md",
              version: 2,
              updatedAt: "2026-10-08T12:00:00.000Z",
              excerpt: "# PoPS Polymerases per second.",
            },
          ],
          nextCursor: null,
        });
        expect(find).toHaveBeenCalledOnce();
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it.each(grants)(
    "returns published download metadata with a $label without serializing the body",
    async ({ scopes }) => {
      const contentMyst = `# PoPS\n\n${"Long definition text. ".repeat(10_000)}`;
      vi.spyOn(prisma.document, "findFirst").mockResolvedValue({
        id: "doc_F5NKM8R2XA",
        slug: "pops",
        isPublic: true,
        title: "PoPS",
        documentType: "definition",
        currentRevisionNumber: 2,
        updatedAt: new Date(),
        createdAt: new Date(),
        createdBy: principal.userId,
        deletedAt: null,
        contentMyst,
        contentSha256: contentHash(contentMyst),
      });
      const response = await callTool(
        { ...principal, scopes: new Set(scopes) },
        "document_read",
        {
          docGuid: "doc_F5NKM8R2XA",
        },
      );
      expect(response).toHaveProperty(
        "result.structuredContent.contentUrl",
        "http://localhost:3000/documents/doc_F5NKM8R2XA.md",
      );
      expect(response).not.toHaveProperty(
        "result.structuredContent.contentMyst",
      );
      expect(JSON.stringify(response)).not.toContain("Long definition text.");
      expect(JSON.stringify(response).length).toBeLessThan(2_000);
    },
  );

  it.each([
    ["documents_search", { query: "   " }],
    ["documents_search", { query: "pops", documentType: "private_draft" }],
    ["documents_search", { query: "pops", limit: 51 }],
    ["documents_search", { query: "pops", cursor: "bad" }],
    ["document_read", { docGuid: "not-a-document" }],
    ["document_read", { docGuid: "doc_F5NKM8R2XA", bearer: "secret" }],
  ])(
    "rejects invalid arguments for %s before database access",
    async (name, args) => {
      const find = vi.spyOn(prisma.document, "findMany");
      const read = vi.spyOn(prisma.document, "findFirst");
      const response = await callTool(principal, name, args);
      expect(response).toHaveProperty("result.isError", true);
      expect(find).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["document_comments_read", { docGuid: "doc_F5NKM8R2XA" }],
    [
      "document_comment_create",
      { docGuid: "doc_F5NKM8R2XA", body: "Suggestion", baseRevision: 2 },
    ],
  ])("still requires document access for %s", async (name, args) => {
    const read = vi.spyOn(prisma.document, "findFirst");
    const response = await callTool(
      { ...principal, scopes: new Set(["drafts:read", "proposals:create"]) },
      name,
      args,
    );
    expect(response).toHaveProperty(
      "result.structuredContent.error",
      "INSUFFICIENT_SCOPE",
    );
    expect(read).not.toHaveBeenCalled();
  });

  it("returns an actionable error for a missing or deleted document", async () => {
    vi.spyOn(prisma.document, "findFirst").mockResolvedValue(null);
    const response = await callTool(principal, "document_read", {
      docGuid: "doc_F5NKM8R2XA",
    });
    expect(response).toHaveProperty("result.isError", true);
    expect(response).toHaveProperty(
      "result.structuredContent.error",
      "DOCUMENT_NOT_FOUND",
    );
  });
});

describe("MCP installed viewers", () => {
  it("discovers the installed release and directs agents to its required guide", async () => {
    const list = await callTool(principal, "viewers_list", { format: "fasta" });
    expect(list).toHaveProperty(
      "result.structuredContent.items.0.ref",
      "seqviz@1",
    );
    const detail = await callTool(principal, "viewer_describe", {
      viewer: "seqviz",
      installation: 1,
    });
    expect(detail).toHaveProperty(
      "result.structuredContent.optionsSchema.additionalProperties",
      false,
    );
    expect(detail).toHaveProperty(
      "result.structuredContent.documentation.0.requiredForAuthoring",
      true,
    );
    expect(detail).toHaveProperty(
      "result.structuredContent.documentation.0.contentUrl",
      expect.stringContaining("/seqviz/1/guide.md"),
    );
    const unknown = await callTool(principal, "viewer_describe", {
      viewer: "seqviz",
      installation: 999,
    });
    expect(unknown).toHaveProperty("result.isError", true);
  });
});

describe("MCP published-document authentication", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(["documents_search", "document_read"])(
    "rejects unauthenticated calls to %s",
    async (name) => {
      const find = vi.spyOn(prisma.document, "findMany");
      const read = vi.spyOn(prisma.document, "findFirst");
      const app = Fastify();
      app.register(mcpRoutes);
      try {
        const response = await app.inject({
          method: "POST",
          url: "/mcp",
          payload: {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name,
              arguments:
                name === "documents_search"
                  ? { query: "pops" }
                  : { docGuid: "doc_F5NKM8R2XA" },
            },
          },
        });
        expect(response.statusCode).toBe(401);
        expect(response.json()).toEqual({ error: "invalid_token" });
        expect(find).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
    },
  );
});
