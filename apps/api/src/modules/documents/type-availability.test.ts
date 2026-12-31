import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@nucb/database";
import type { DocumentTypeData } from "@nucb/contracts";
import { attachWebIdentity, type Principal } from "../../auth/principal.js";
import { createAiDocumentDraft } from "../editorial/service.js";
import * as authoring from "../editorial/authoring-context.js";
import { draftCreate } from "../mcp/drafts.js";
import * as protocol from "../protocol/service.js";
import { documentRoutes } from "./routes.js";

const principal: Principal = {
  userId: "00000000-0000-4000-8000-000000000001",
  displayName: "Demoauthor",
  channel: "mcp",
  scopes: new Set(["drafts:read", "proposals:create"]),
  clientGrantId: "00000000-0000-4000-8000-000000000099",
};
const unavailableTypes = ["protocol", "component_summary", "guide"] as const;
const contentMyst = "# Existing document\n\nPublished text.\n";

function authenticatedApp() {
  const app = Fastify();
  app.addHook("onRequest", async (request) => {
    attachWebIdentity(request, {
      ...principal,
      channel: "web",
      email: "demoauthor@example.com",
      emailVerified: true,
      sessionId: "test-session",
    });
  });
  app.register(documentRoutes);
  return app;
}

function mockCurrentDocument(documentType: DocumentTypeData) {
  const current = {
    id: "doc_F5NKM8R2XA",
    createdBy: principal.userId,
    currentRevisionNumber: 1,
    title: "Existing document",
    contentMyst,
    documentType,
  };
  vi.spyOn(prisma.documentOwner, "findUnique").mockResolvedValue({
    userId: principal.userId,
  } as never);
  vi.spyOn(prisma.user, "upsert").mockResolvedValue({} as never);
  vi.spyOn(prisma.document, "findFirstOrThrow").mockResolvedValue(
    current as never,
  );
  vi.spyOn(prisma, "$transaction").mockImplementation(async (run) =>
    run(prisma),
  );
  return current;
}

describe("document type availability enforcement", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(unavailableTypes)(
    "rejects %s creation through every draft service before database access",
    async (documentType) => {
      const transaction = vi.spyOn(prisma, "$transaction");
      const find = vi.spyOn(prisma.document, "findMany");
      const expected = { code: "DOCUMENT_TYPE_UNAVAILABLE", statusCode: 400 };
      await expect(
        createAiDocumentDraft(
          principal,
          { assignedTo: principal.userId, guideId: "guide", documentType },
          "http://localhost:5183",
        ),
      ).rejects.toMatchObject(expected);
      await expect(
        draftCreate(principal, { documentType, instructions: "Create" }),
      ).rejects.toMatchObject(expected);
      await expect(
        protocol.createDraft(principal, {
          instructions: "Create",
          targets: [{ operation: "create", documentType }],
        }),
      ).rejects.toMatchObject(expected);
      expect(transaction).not.toHaveBeenCalled();
      expect(find).not.toHaveBeenCalled();
    },
  );

  it("requires an explicit type instead of defaulting new targets to Guide", async () => {
    await expect(
      protocol.createDraft(principal, {
        instructions: "Create",
        targets: [{ operation: "create" }],
      }),
    ).rejects.toMatchObject({ code: "DOCUMENT_TYPE_REQUIRED" });
  });

  it.each(unavailableTypes)(
    "rejects %s manual creation before opening a transaction",
    async (documentType) => {
      const transaction = vi.spyOn(prisma, "$transaction");
      const app = authenticatedApp();
      try {
        const response = await app.inject({
          method: "POST",
          url: "/documents",
          payload: { slug: "new-document", contentMyst, documentType },
        });
        expect(response.statusCode).toBe(400);
        expect(response.json().code).toBe("DOCUMENT_TYPE_UNAVAILABLE");
        expect(transaction).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
    },
  );

  it.each(unavailableTypes)(
    "rejects reclassification to %s without changing the document",
    async (documentType) => {
      mockCurrentDocument("component");
      const update = vi.spyOn(prisma.document, "updateMany");
      const app = authenticatedApp();
      try {
        const response = await app.inject({
          method: "PATCH",
          url: "/documents/doc_F5NKM8R2XA",
          payload: { baseRevision: 1, contentMyst, documentType },
        });
        expect(response.statusCode).toBe(400);
        expect(response.json().code).toBe("DOCUMENT_TYPE_UNAVAILABLE");
        expect(update).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
    },
  );

  it.each(unavailableTypes)(
    "preserves an existing %s type when the editor submits its current value",
    async (documentType) => {
      mockCurrentDocument(documentType);
      const app = authenticatedApp();
      try {
        const response = await app.inject({
          method: "PATCH",
          url: "/documents/doc_F5NKM8R2XA",
          payload: { baseRevision: 1, contentMyst, documentType },
        });
        // The unchanged content reaches normal edit validation, not the
        // availability error used for creation or a type change.
        expect(response.statusCode).toBe(409);
        expect(response.json().code).toBe("NO_CHANGES");
      } finally {
        await app.close();
      }
    },
  );

  it.each(unavailableTypes)(
    "still lets agents start edit drafts for existing %s documents",
    async (documentType) => {
      vi.spyOn(prisma, "$queryRaw").mockResolvedValue([]);
      vi.spyOn(prisma.document, "findFirst").mockResolvedValue({
        documentType,
      } as never);
      vi.spyOn(authoring, "loadAuthoringContext").mockResolvedValue(
        {} as never,
      );
      const create = vi.spyOn(protocol, "createDraft").mockResolvedValue({
        draftGuid: "draft_T8VQN2S4WY",
      } as never);
      await expect(
        draftCreate(principal, {
          docGuid: "doc_F5NKM8R2XA",
          instructions: "Edit this existing document",
        }),
      ).resolves.toMatchObject({ documentType });
      expect(create).toHaveBeenCalledWith(
        principal,
        expect.objectContaining({
          targets: [{ operation: "update", docGuid: "doc_F5NKM8R2XA" }],
        }),
      );
    },
  );
});
