import { createHash, randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import type { Principal } from "../src/auth/principal.js";

dotenv.config({
  path: resolve(dirname(fileURLToPath(import.meta.url)), "../../../.env"),
  quiet: true,
});

const { prisma, draftGuid, assetGuid } = await import("@nucb/database");
const { buildApp } = await import("../src/app.js");
const { createDraft, draftOpen, stageDraftDocument } =
  await import("../src/modules/protocol/service.js");
const { MemoryAssetStore, setAssetStoreForTests } =
  await import("../src/modules/assets/store.js");

describe.runIf(process.env.RUN_INTEGRATION === "1")(
  "one working draft for people and agents",
  () => {
    const app = buildApp();
    const owner = randomUUID();
    const coowner = randomUUID();
    const token = randomUUID();
    const otherToken = randomUUID();
    const headers = { cookie: `nucb_session=${token}` };
    const otherHeaders = { cookie: `nucb_session=${otherToken}` };
    const docs: string[] = [];
    const clientId = `https://working-draft.example/${randomUUID()}`;
    let agent: Principal;
    const base = "# Working document\n\nFirst paragraph.\n\nLast paragraph.\n";
    const manual = base.replace("First paragraph.", "My unfinished writing.");
    beforeAll(async () => {
      setAssetStoreForTests(new MemoryAssetStore());
      for (const [id, raw] of [
        [owner, token],
        [coowner, otherToken],
      ]) {
        await prisma.user.create({
          data: {
            id,
            displayName: id,
            email: `${id}@working.example`,
            emailVerifiedAt: new Date(),
            passwordHash: "integration-test-only",
          },
        });
        await prisma.webSession.create({
          data: {
            userId: id!,
            tokenHash: createHash("sha256").update(raw!).digest("hex"),
            expiresAt: new Date(Date.now() + 600_000),
          },
        });
      }
      await prisma.mcpOAuthClient.create({
        data: { id: clientId, name: "Working draft tests", redirectUris: [] },
      });
      const grant = await prisma.mcpClientGrant.create({
        data: {
          userId: owner,
          clientId,
          clientName: "Working draft tests",
          scopes: ["drafts:read", "proposals:create"],
          resource: "http://localhost:3000/mcp",
          expiresAt: new Date(Date.now() + 600_000),
        },
      });
      agent = {
        userId: owner,
        displayName: owner,
        channel: "mcp",
        scopes: new Set(["drafts:read", "proposals:create"]),
        clientGrantId: grant.id,
      };
    });
    afterAll(async () => {
      await app.close();
      await prisma.assetReference.deleteMany({
        where: { documentId: { in: docs } },
      });
      await prisma.document.deleteMany({ where: { id: { in: docs } } });
      await prisma.editorialDraft.deleteMany({
        where: { assignedTo: { in: [owner, coowner] } },
      });
      await prisma.draft.deleteMany({
        where: { assignedTo: { in: [owner, coowner] } },
      });
      await prisma.asset.deleteMany({
        where: { createdBy: { in: [owner, coowner] } },
      });
      await prisma.mcpClientGrant.deleteMany({ where: { userId: owner } });
      await prisma.mcpOAuthClient.delete({ where: { id: clientId } });
      await prisma.webSession.deleteMany({
        where: { userId: { in: [owner, coowner] } },
      });
      await prisma.user.deleteMany({ where: { id: { in: [owner, coowner] } } });
    });
    async function document() {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/documents",
        headers,
        payload: {
          slug: `working-${randomUUID()}`,
          documentType: "component",
          contentMyst: base,
        },
      });
      expect(response.statusCode, response.body).toBe(201);
      const id = response.json().id as string;
      docs.push(id);
      await prisma.documentOwner.create({
        data: { documentId: id, userId: coowner, addedBy: owner },
      });
      return id;
    }
    const state = (id: string, h = headers) =>
      app.inject({
        method: "GET",
        url: `/api/v1/documents/${id}/working-draft`,
        headers: h,
      });
    async function open(id: string, payload = {}, h = headers) {
      const response = await app.inject({
        method: "POST",
        url: `/api/v1/documents/${id}/working-draft`,
        headers: h,
        payload,
      });
      expect(response.statusCode, response.body).toBe(200);
      return response.json().draftGuid as string;
    }
    const preview = (id: string, h = headers) =>
      app.inject({
        method: "GET",
        url: `/api/v1/editorial-drafts/${id}/preview`,
        headers: h,
      });
    const save = (
      id: string,
      doc: string,
      contentMyst: string,
      revision: number,
      publishedBaseVersion?: number,
    ) =>
      app.inject({
        method: "PUT",
        url: `/api/v1/editorial-drafts/${id}/preview/documents/${doc}`,
        headers,
        payload: { contentMyst, revision, publishedBaseVersion },
      });
    const publish = (id: string, workspaceRevision: number) =>
      app.inject({
        method: "POST",
        url: `/api/v1/editorial-drafts/${id}/preview/accept`,
        headers,
        payload: { workspaceRevision },
      });

    it("opens starting text before any agent submission and serializes repeated opens", async () => {
      const doc = await document();
      expect((await state(doc)).json().hasWork).toBe(false);
      const ids = await Promise.all([open(doc), open(doc), open(doc)]);
      expect(new Set(ids).size).toBe(1);
      const current = await preview(ids[0]!);
      expect(current.statusCode, current.body).toBe(200);
      expect(current.json()).toMatchObject({
        readOnly: false,
        previewRevision: 0,
        documents: [{ contentMyst: base, revision: 0 }],
      });
      expect((await publish(ids[0]!, 0)).statusCode).toBe(400);
      const saved = await save(ids[0]!, doc, "# Incomplete\n\nunfinished {", 0);
      expect(saved.statusCode, saved.body).toBe(200);
      expect(
        (await preview(ids[0]!)).json().documents[0].contentMyst,
      ).toContain("unfinished {");
    });

    it("migrates legacy saved source and its assets, and lets the agent continue exactly that draft", async () => {
      const doc = await document();
      const assetId = assetGuid();
      const name = `${assetId}_AEBAGBAFAYD2.txt`;
      await prisma.asset.create({
        data: {
          id: assetId,
          status: "ready",
          originalFilename: "notes.txt",
          safeFilename: name,
          canonicalName: name,
          createdBy: owner,
          createdVia: "web",
          mediaType: "text/plain",
        },
      });
      const legacySource = `${manual}\n[Notes](./assets/${name})\n`;
      const old = await app.inject({
        method: "PUT",
        url: `/api/v1/documents/${doc}/saved-edits`,
        headers,
        payload: { contentMyst: legacySource, baseRevision: 1, rowVersion: 0 },
      });
      expect(old.statusCode, old.body).toBe(200);
      const created = await createDraft(agent, {
        instructions: "Continue my draft",
        targets: [{ operation: "update", docGuid: doc }],
      });
      expect(
        (await preview(created.draftGuid)).json().documents[0].contentMyst,
      ).toBe(legacySource);
      expect(
        await prisma.documentSavedEdit.count({
          where: { documentId: doc, userId: owner },
        }),
      ).toBe(0);
      expect(await open(doc)).toBe(created.draftGuid);
      expect(
        (await prisma.asset.findUniqueOrThrow({ where: { id: assetId } }))
          .protocolDraftId,
      ).toBe(created.draftGuid);
      const opened = await draftOpen(agent, created.draftGuid);
      expect("bearer" in opened).toBe(true);
      if (!("bearer" in opened)) throw new Error("Expected editing credential");
      const candidate = (await preview(created.draftGuid)).json().documents[0];
      const upload = await stageDraftDocument({
        draftGuid: created.draftGuid,
        bearer: opened.bearer,
        docGuid: doc,
        bytes: Buffer.from(
          legacySource.replace("Last paragraph.", "Agent improvement."),
        ),
        ifMatch: candidate.etag,
      });
      const changed = (await preview(created.draftGuid)).json();
      expect(changed.documents[0].contentMyst).toContain(
        "My unfinished writing.",
      );
      expect(changed.documents[0].contentMyst).toContain("Agent improvement.");
      expect(changed.agentRevising).toBe(true);
      expect(
        (await save(created.draftGuid, doc, "stale overwrite", 1)).statusCode,
      ).toBe(412);
      // No submission/approval stage is required for account publication.
      const published = await publish(
        created.draftGuid,
        upload.workspaceRevision,
      );
      expect(published.statusCode, published.body).toBe(200);
      expect(published.json().proposals[0].autoAccepted).toBe(true);
      expect((await state(doc)).json().hasWork).toBe(false);
      expect(
        await prisma.assetReference.count({
          where: { assetId, referenceKind: "revision" },
        }),
      ).toBeGreaterThan(0);
      await expect(
        stageDraftDocument({
          draftGuid: created.draftGuid,
          bearer: opened.bearer,
          docGuid: doc,
          bytes: Buffer.from(manual),
          ifMatch: upload.etag,
        }),
      ).rejects.toMatchObject({ code: "DRAFT_NOT_WRITABLE" });
    });

    it("keeps legacy alternatives and remembers an explicit choice without picking the latest", async () => {
      const doc = await document();
      const old = await prisma.documentSavedEdit.create({
        data: {
          documentId: doc,
          userId: owner,
          baseRevision: 1,
          contentMyst: manual,
        },
      });
      const id = draftGuid();
      await prisma.draft.create({
        data: {
          id,
          assignedTo: owner,
          createdBy: owner,
          instructions: "An existing independent draft",
          status: "in_progress",
          targets: {
            create: {
              operation: "update",
              docGuid: doc,
              baseVersion: 1,
              baseSha256: createHash("sha256").update(base).digest("hex"),
            },
          },
        },
      });
      const ambiguous = await app.inject({
        method: "POST",
        url: `/api/v1/documents/${doc}/working-draft`,
        headers,
        payload: {},
      });
      expect(ambiguous.json().code).toBe("WORKING_DRAFT_CHOICE_REQUIRED");
      const chosen = await open(doc, {
        savedEditId: old.id,
        rowVersion: old.rowVersion,
      });
      expect(chosen).not.toBe(id);
      expect((await preview(chosen)).json().documents[0].contentMyst).toBe(
        manual,
      );
      expect((await state(doc)).json()).toMatchObject({
        selectedDraftGuid: chosen,
        items: expect.arrayContaining([
          {
            draftGuid: id,
            title: expect.any(String),
            updatedAt: expect.any(String),
            targetCount: 1,
            lastEditor: null,
            agentActive: false,
          },
        ]),
      });
      expect(await open(doc)).toBe(chosen);
      expect((await preview(id)).statusCode).toBe(200);
      expect(await open(doc, { draftGuid: id })).toBe(id);
    });

    it("keeps coowner drafts private and rejects foreign draft selections", async () => {
      const doc = await document();
      const mine = await open(doc);
      await save(mine, doc, manual, 0);
      expect((await state(doc, otherHeaders)).json().hasWork).toBe(false);
      const theirs = await open(doc, {}, otherHeaders);
      expect(theirs).not.toBe(mine);
      expect((await preview(mine, otherHeaders)).statusCode).toBe(404);
      const selected = await app.inject({
        method: "POST",
        url: `/api/v1/documents/${doc}/working-draft`,
        headers: otherHeaders,
        payload: { draftGuid: mine },
      });
      expect(selected.statusCode).toBe(404);
      expect((await preview(mine)).json().documents[0].contentMyst).toBe(
        manual,
      );
    });

    it("checks the exact workspace revision and combines simultaneous human and agent edits", async () => {
      const doc = await document();
      const draft = await open(doc);
      const initial = await save(draft, doc, manual, 0);
      const newer = manual.replace("Last paragraph.", "Another saved change.");
      await save(draft, doc, newer, 1);
      expect(
        (await publish(draft, initial.json().workspaceRevision)).json().code,
      ).toBe("DRAFT_ADVANCED");
      const combined = await app.inject({
        method: "POST",
        url: `/api/v1/editorial-drafts/${draft}/preview/documents/${doc}/merge`,
        headers,
        payload: {
          revision: 1,
          contentMyst: manual.replace(
            "My unfinished writing.",
            "My current typing.",
          ),
        },
      });
      expect(combined.statusCode, combined.body).toBe(200);
      expect(combined.json().contentMyst).toContain("My current typing.");
      expect(combined.json().contentMyst).toContain("Another saved change.");
      expect(combined.json().revision).toBe(2);
      expect((await preview(draft)).json().documents[0].contentMyst).toBe(
        newer,
      );
    });

    it("merges newer published content and provides conflict source without closing the draft", async () => {
      const doc = await document();
      const draft = await open(doc);
      const saved = await save(draft, doc, manual, 0);
      const external = await app.inject({
        method: "PATCH",
        url: `/api/v1/documents/${doc}`,
        headers: otherHeaders,
        payload: {
          baseRevision: 1,
          contentMyst: base.replace(
            "First paragraph.",
            "Other owner's wording.",
          ),
        },
      });
      expect(external.statusCode, external.body).toBe(200);
      const conflict = await publish(draft, saved.json().workspaceRevision);
      expect(conflict.json()).toMatchObject({
        code: "PUBLISHED_VERSION_CONFLICT",
        documentId: doc,
        publishedVersion: 2,
      });
      expect(conflict.json().autoMergedContentMyst).toContain("<<<<<<< theirs");
      expect((await preview(draft)).json().readOnly).toBe(false);
      const resolved = await save(
        draft,
        doc,
        manual.replace("My unfinished writing.", "Combined wording."),
        1,
        2,
      );
      expect(resolved.statusCode, resolved.body).toBe(200);
      const published = await publish(draft, resolved.json().workspaceRevision);
      expect(published.statusCode, published.body).toBe(200);
      expect(published.json().proposals[0].autoAccepted).toBe(true);
    });

    it("retains grouped targets and expires activity notices without blocking publication", async () => {
      const first = await document();
      const second = await document();
      const grouped = await createDraft(agent, {
        instructions: "Update both pages",
        targets: [
          { operation: "update", docGuid: first },
          { operation: "update", docGuid: second },
        ],
      });
      expect(await open(first)).toBe(grouped.draftGuid);
      expect(await open(second)).toBe(grouped.draftGuid);
      const reused = await createDraft(agent, {
        instructions: "Continue first page",
        targets: [{ operation: "update", docGuid: first }],
      });
      expect(reused.draftGuid).toBe(grouped.draftGuid);
      expect(reused.targets).toHaveLength(2);
      await prisma.draft.update({
        where: { id: grouped.draftGuid },
        data: {
          agentActiveAt: new Date(Date.now() - 180_000),
          reviewStatus: "drafting",
        },
      });
      expect((await preview(grouped.draftGuid)).json()).toMatchObject({
        agentRevising: false,
        documents: expect.any(Array),
      });
      expect((await preview(grouped.draftGuid)).json().documents).toHaveLength(
        2,
      );
      const firstSaved = await save(grouped.draftGuid, first, manual, 0);
      const partial = await publish(
        grouped.draftGuid,
        firstSaved.json().workspaceRevision,
      );
      expect(partial.json().code).toBe("DRAFT_CANDIDATE_MISSING");
      expect((await preview(grouped.draftGuid)).json().readOnly).toBe(false);
      const secondSaved = await save(grouped.draftGuid, second, manual, 0);
      const complete = await publish(
        grouped.draftGuid,
        secondSaved.json().workspaceRevision,
      );
      expect(complete.statusCode, complete.body).toBe(200);
      expect(complete.json().proposals).toHaveLength(2);
      expect(
        complete
          .json()
          .proposals.every(
            (item: { autoAccepted: boolean }) => item.autoAccepted,
          ),
      ).toBe(true);
    });
  },
);
