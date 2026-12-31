import { createHash, randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import {
  InMemoryTransport,
  type JSONRPCMessage,
} from "@modelcontextprotocol/server";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Principal } from "../src/auth/principal.js";

dotenv.config({
  path: resolve(dirname(fileURLToPath(import.meta.url)), "../../../.env"),
  quiet: true,
});

describe.runIf(process.env.RUN_INTEGRATION === "1")(
  "MCP document drafts",
  () => {
    let database: typeof import("@nucb/database");
    let protocol: typeof import("../src/modules/protocol/service.js");
    let app: FastifyInstance;
    let principal: Principal;
    let userId = "";
    let grantId = "";
    let otherUserId = "";
    const documentIds: string[] = [];
    const clientId = `https://draft-test.example/${randomUUID()}`;
    const sessionToken = randomUUID();
    const headers = { cookie: `nucb_session=${sessionToken}` };

    beforeAll(async () => {
      database = await import("@nucb/database");
      protocol = await import("../src/modules/protocol/service.js");
      const { MemoryAssetStore, setAssetStoreForTests } =
        await import("../src/modules/assets/store.js");
      setAssetStoreForTests(new MemoryAssetStore());
      const { buildApp } = await import("../src/app.js");
      app = buildApp();
      const user = await database.prisma.user.create({
        data: {
          displayName: `MCP draft test ${randomUUID()}`,
          email: `draft-${randomUUID()}@integration.example`,
          passwordHash: "integration-test-only",
          emailVerifiedAt: new Date(),
        },
      });
      userId = user.id;
      const otherUser = await database.prisma.user.create({
        data: { displayName: `Other draft owner ${randomUUID()}` },
      });
      otherUserId = otherUser.id;
      await database.prisma.webSession.create({
        data: {
          userId,
          tokenHash: createHash("sha256").update(sessionToken).digest("hex"),
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      await database.prisma.mcpOAuthClient.create({
        data: { id: clientId, name: "Draft test", redirectUris: [] },
      });
      const grant = await database.prisma.mcpClientGrant.create({
        data: {
          userId,
          clientId,
          clientName: "Draft test",
          scopes: ["drafts:read", "proposals:create"],
          resource: "http://localhost:3000/mcp",
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      grantId = grant.id;
      principal = {
        userId,
        displayName: user.displayName,
        channel: "mcp",
        scopes: new Set(["drafts:read", "proposals:create"]),
        clientGrantId: grant.id,
        clientName: grant.clientName,
      };
    });

    afterAll(async () => {
      await app?.close();
      if (userId) {
        await database.prisma.editorialDraftLink.deleteMany({
          where: { draft: { assignedTo: userId } },
        });
        await database.prisma.editorialDraft.deleteMany({
          where: { assignedTo: userId },
        });
        await database.prisma.draft.deleteMany({
          where: { assignedTo: userId },
        });
        await database.prisma.webSession.deleteMany({ where: { userId } });
      }
      await database.prisma.assetReference.deleteMany({
        where: { documentId: { in: documentIds } },
      });
      await database.prisma.document.deleteMany({
        where: { id: { in: documentIds } },
      });
      if (userId)
        await database.prisma.asset.deleteMany({
          where: { createdBy: userId },
        });
      if (grantId)
        await database.prisma.mcpClientGrant.delete({ where: { id: grantId } });
      await database.prisma.mcpOAuthClient.deleteMany({
        where: { id: clientId },
      });
      if (otherUserId)
        await database.prisma.user.delete({ where: { id: otherUserId } });
      if (userId) await database.prisma.user.delete({ where: { id: userId } });
      await database.prisma.$disconnect();
    });

    async function callTool(
      name: string,
      args: Record<string, unknown>,
      expectedError?: string,
    ) {
      const { serverFor } = await import("../src/modules/mcp/routes.js");
      const server = serverFor(principal);
      const [client, transport] = InMemoryTransport.createLinkedPair();
      const pending = new Map<unknown, (message: JSONRPCMessage) => void>();
      client.onmessage = (message) => {
        if ("id" in message) pending.get(message.id)?.(message);
      };
      async function request(
        id: number,
        method: string,
        params: Record<string, unknown>,
      ) {
        const response = new Promise<JSONRPCMessage>((resolve) =>
          pending.set(id, resolve),
        );
        await client.send({ jsonrpc: "2.0", id, method, params });
        return response;
      }
      await client.start();
      await server.connect(transport);
      try {
        await request(1, "initialize", {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "draft-test", version: "1.0.0" },
        });
        await client.send({
          jsonrpc: "2.0",
          method: "notifications/initialized",
        });
        const response = await request(2, "tools/call", {
          name,
          arguments: args,
        });
        if (!("result" in response)) throw new Error(JSON.stringify(response));
        const result = response.result as {
          isError?: boolean;
          structuredContent: Record<string, unknown>;
        };
        if (expectedError) {
          expect(result.isError).toBe(true);
          expect(result.structuredContent.error).toBe(expectedError);
        } else expect(result.isError, JSON.stringify(result)).not.toBe(true);
        return result.structuredContent;
      } finally {
        await server.close();
        await client.close();
      }
    }

    async function createPublishedDocument() {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/documents",
        headers,
        payload: {
          slug: `mcp-edit-${randomUUID()}`,
          documentType: "component",
          contentMyst: "# Original guide\n\nOriginal published text.\n",
        },
      });
      expect(response.statusCode, response.body).toBe(201);
      const id = response.json().id as string;
      documentIds.push(id);
      await database.prisma.document.update({
        where: { id },
        data: { isPublic: true },
      });
      return id;
    }

    async function uploadAndSubmit(draftId: string) {
      const opened = await callTool("draft_open", { draftGuid: draftId });
      const openingInstructions = (opened.nextActions as string[]).join("\n");
      expect(openingInstructions).toContain(
        "whenever you resume an existing draft after any user message",
      );
      expect(openingInstructions).toContain(
        "Draft comments are the user's feedback inbox",
      );
      expect(openingInstructions).toContain("do not drive the IAB");
      expect(openingInstructions).toContain(
        "proactively open that exact URL in a visible in-app browser (IAB)",
      );
      const target = (
        opened.targets as Array<{
          contentUrl: string;
          candidateUploadUrl: string;
          baseVersion: number;
        }>
      )[0]!;
      expect(target.baseVersion).toBe(1);
      const authorization = { authorization: `Bearer ${opened.bearer}` };
      const source = await app.inject({
        method: "GET",
        url: new URL(target.contentUrl).pathname,
        headers: authorization,
      });
      expect(source.statusCode, source.body).toBe(200);
      expect(source.body).toContain("Original published text.");
      const upload = await app.inject({
        method: "PUT",
        url: new URL(target.candidateUploadUrl).pathname,
        headers: { ...authorization, "content-type": "text/markdown" },
        payload: "# Revised guide\n\nClearer draft text.\n",
      });
      expect(upload.statusCode, upload.body).toBe(200);
      const submitted = await callTool("draft_submit_change", {
        draftGuid: draftId,
      });
      expect(submitted.tellTheUser).toEqual(
        expect.stringContaining(
          "return to this conversation and ask me to continue",
        ),
      );
      expect(submitted.tellTheUser).toEqual(
        expect.stringContaining("do not need to copy it here"),
      );
      const nextActions = (submitted.nextActions as string[]).join("\n");
      expect(nextActions).toContain("not in document comments");
      expect(nextActions).toContain(
        "Before the final handoff, refresh the manifest and comments again",
      );
      expect(nextActions).toContain(
        "proactively open that exact URL in a visible in-app browser (IAB)",
      );
      expect(nextActions).toContain(
        "show that tab without reloading or replacing it",
      );
      expect(nextActions).toContain(
        "Never open reviewUrl or previewUrl in the IAB",
      );
      return submitted;
    }

    it("retains a submitted draft's old figure through cleanup and publishes it with its real asset ID", async () => {
      const docGuid = await createPublishedDocument();
      const created = await callTool("draft_create", {
        docGuid,
        instructions: "Add a figure.",
      });
      const draftGuid = created.draftGuid as string;
      const opened = await callTool("draft_open", { draftGuid });
      const bearer = opened.bearer as string;
      await protocol.stageDraftAsset({
        draftGuid,
        bearer,
        filename: "figure.png",
        bytes: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "base64",
        ),
      });
      const asset = await database.prisma.asset.findFirstOrThrow({
        where: { protocolDraftId: draftGuid },
      });
      expect(asset.id).toBe(asset.canonicalName);
      await protocol.stageDraftDocument({
        draftGuid,
        bearer,
        docGuid,
        bytes: Buffer.from(
          "# Original guide\n\n```{figure} ./assets/figure.png\n:alt: Example figure\n\nA new figure.\n```\n",
        ),
      });
      const submitted = await callTool("draft_submit_change", { draftGuid });
      await database.prisma.asset.update({
        where: { id: asset.id },
        data: { createdAt: new Date(0) },
      });
      expect(
        await database.prisma.assetReference.count({
          where: { assetId: asset.id },
        }),
      ).toBe(0);
      const { cleanupStagedAssets } =
        await import("../src/modules/assets/service.js");
      // Only epoch-dated test uploads are eligible, keeping local data intact.
      await cleanupStagedAssets(new Date(1));
      const preview = await protocol.draftPreviewAsset(
        draftGuid,
        asset.canonicalName!,
        { principal: { ...principal, channel: "web" } },
      );
      expect(preview.bytes.length).toBeGreaterThan(0);
      const accepted = await protocol.acceptDraft(
        { ...principal, channel: "web" },
        {
          draftGuid,
          workspaceRevision: submitted.submittedRevision as number,
        },
      );
      expect(accepted.proposals).toEqual([
        expect.objectContaining({
          docGuid,
          autoAccepted: true,
          autoAcceptError: null,
        }),
      ]);
      const published = await database.prisma.document.findUniqueOrThrow({
        where: { id: docGuid },
      });
      expect(published.currentRevisionNumber).toBe(2);
      expect(published.contentMyst).toContain(
        `./assets/${asset.canonicalName}`,
      );
      expect(
        await database.prisma.assetReference.findMany({
          where: { documentId: docGuid, referenceKind: "revision" },
        }),
      ).toEqual([
        expect.objectContaining({ assetId: asset.id, revisionNumber: 2 }),
      ]);
      // Later owner edits must also resolve the canonical name to the stored ID.
      const edited = await app.inject({
        method: "PATCH",
        url: `/api/v1/documents/${docGuid}`,
        headers,
        payload: {
          baseRevision: 2,
          contentMyst: published.contentMyst + "\nA later edit.\n",
        },
      });
      expect(edited.statusCode, edited.body).toBe(200);
    });

    it("starts a revision draft on the user's own document without changing the published version", async () => {
      const docGuid = await createPublishedDocument();
      const created = await callTool("draft_create", {
        docGuid,
        instructions: "Clarify the guide.",
      });
      expect(created).toMatchObject({
        documentType: "component",
        targets: [{ operation: "update", docGuid, baseVersion: 1 }],
      });
      const draftId = created.draftGuid as string;
      const listed = await app.inject({
        method: "GET",
        url: `/api/v1/documents/${docGuid}/drafts`,
        headers,
      });
      expect(listed.statusCode, listed.body).toBe(200);
      expect(listed.json().items).toEqual([
        expect.objectContaining({ draftGuid: draftId }),
      ]);
      const library = await app.inject({
        method: "GET",
        url: "/api/v1/documents",
        headers,
      });
      expect(library.json().items).toContainEqual(
        expect.objectContaining({ id: docGuid, draftCount: 1 }),
      );
      await uploadAndSubmit(draftId);
      const preview = await protocol.browserDraftPreview(
        { ...principal, channel: "web" },
        draftId,
      );
      expect(preview.documents).toEqual([
        expect.objectContaining({
          docGuid,
          title: "Revised guide",
          acceptAction: "publish",
        }),
      ]);
      const published = await database.prisma.document.findUniqueOrThrow({
        where: { id: docGuid },
      });
      expect(published.currentRevisionNumber).toBe(1);
      expect(published.contentMyst).toContain("Original published text.");
      expect(
        await database.prisma.documentChangeProposal.count({
          where: { documentId: docGuid },
        }),
      ).toBe(0);
    });

    it("blocks agent-initiated edits on another owner's document but allows a UI-created draft", async () => {
      const docGuid = await createPublishedDocument();
      await database.prisma.documentOwner.update({
        where: { documentId_userId: { documentId: docGuid, userId } },
        data: { userId: otherUserId },
      });
      const before = await database.prisma.draft.count({
        where: { assignedTo: userId },
      });
      const rejected = await callTool(
        "draft_create",
        {
          docGuid,
          instructions: "Change someone else's guide.",
        },
        "DOCUMENT_OWNER_REQUIRED",
      );
      expect(rejected.nextAction).toContain("UI");
      // Enforce the restriction in the shared service too, including mixed target sets.
      await expect(
        protocol.createDraft(principal, {
          instructions:
            "Change another owner's guide and create a related document.",
          targets: [
            { operation: "create", documentType: "component" },
            { operation: "update", docGuid },
          ],
        }),
      ).rejects.toMatchObject({
        code: "DOCUMENT_OWNER_REQUIRED",
        statusCode: 403,
      });
      expect(
        await database.prisma.draft.count({ where: { assignedTo: userId } }),
      ).toBe(before);

      const guide = await database.prisma.editorialGuide.findFirstOrThrow({
        where: { deletedAt: null },
      });
      const uiCreated = await app.inject({
        method: "POST",
        url: `/api/v1/documents/${docGuid}/ai-drafts`,
        headers,
        payload: { assignedTo: userId, guideId: guide.id },
      });
      expect(uiCreated.statusCode, uiCreated.body).toBe(201);
      const draftId = uiCreated.json().draft.draftId as string;
      await uploadAndSubmit(draftId);
      const preview = await protocol.browserDraftPreview(
        { ...principal, channel: "web" },
        draftId,
      );
      expect(preview.documents).toEqual([
        expect.objectContaining({ docGuid, acceptAction: "propose" }),
      ]);
      const published = await database.prisma.document.findUniqueOrThrow({
        where: { id: docGuid },
      });
      expect(published.currentRevisionNumber).toBe(1);
      expect(published.contentMyst).toContain("Original published text.");
      expect(
        await database.prisma.documentChangeProposal.count({
          where: { documentId: docGuid },
        }),
      ).toBe(0);
    });

    it("creates, lists, opens, uploads, and submits a private draft without manual setup", async () => {
      const created = await callTool("draft_create", {
        documentType: "definition",
        instructions: "  Explain thermal drift.  ",
      });
      const draftId = created.draftGuid as string;
      const docGuid = (created.targets as Array<{ docGuid: string }>)[0]!
        .docGuid;
      expect(created).toMatchObject({
        status: "ready",
        instructions: "Explain thermal drift.",
        expiresAt: null,
      });
      const stored = await database.prisma.draft.findUniqueOrThrow({
        where: { id: draftId },
        include: { targets: true },
      });
      expect(stored).toMatchObject({
        assignedTo: userId,
        createdBy: userId,
        mcpClientGrantId: grantId,
      });
      expect(stored.targets).toEqual([
        expect.objectContaining({
          operation: "create",
          documentType: "definition",
        }),
      ]);
      expect(
        await database.prisma.document.findUnique({ where: { id: docGuid } }),
      ).toBeNull();

      const listed = await app.inject({
        method: "GET",
        url: "/api/v1/drafts/new-documents",
        headers,
      });
      expect(listed.statusCode, listed.body).toBe(200);
      expect(listed.json().items).toEqual([
        expect.objectContaining({ draftGuid: draftId }),
      ]);
      await expect(
        protocol.draftOpen(
          { ...principal, clientGrantId: randomUUID() },
          draftId,
        ),
      ).rejects.toMatchObject({ code: "DRAFT_NOT_FOUND" });
      await expect(
        protocol.draftOpen({ ...principal, userId: randomUUID() }, draftId),
      ).rejects.toMatchObject({ code: "DRAFT_NOT_FOUND" });

      const opened = await callTool("draft_open", { draftGuid: draftId });
      const target = (
        opened.targets as Array<{
          candidateUploadUrl: string;
          documentSpecification: { docGuid: string; contentUrl: string };
        }>
      )[0]!;
      expect(target.documentSpecification.docGuid).toBe(
        database.DOCUMENT_TYPE_GUIDE_IDS.definition,
      );
      const authorization = { authorization: `Bearer ${opened.bearer}` };
      const source = await app.inject({
        method: "GET",
        url: new URL(target.documentSpecification.contentUrl).pathname,
        headers: authorization,
      });
      expect(source.statusCode, source.body).toBe(200);
      const upload = await app.inject({
        method: "PUT",
        url: new URL(target.candidateUploadUrl).pathname,
        headers: { ...authorization, "content-type": "text/markdown" },
        payload:
          "# Thermal drift\n\nA change in a sensor's output caused by temperature changes.\n",
      });
      expect(upload.statusCode, upload.body).toBe(200);
      const submitted = await callTool("draft_submit_change", {
        draftGuid: draftId,
      });
      expect(submitted.previewUrl).toBe(created.previewUrl);
      const preview = await protocol.browserDraftPreview(
        { ...principal, channel: "web" },
        draftId,
      );
      expect(preview.documents).toEqual([
        expect.objectContaining({
          docGuid,
          title: "Thermal drift",
          acceptAction: "publish",
        }),
      ]);
      const updatedList = await app.inject({
        method: "GET",
        url: "/api/v1/drafts/new-documents",
        headers,
      });
      expect(updatedList.json().items).toEqual([
        expect.objectContaining({
          draftGuid: draftId,
          subject: "Thermal drift",
          reviewStatus: "awaiting_review",
        }),
      ]);
      expect(
        await database.prisma.document.findUnique({ where: { id: docGuid } }),
      ).toBeNull();
    });
  },
);
