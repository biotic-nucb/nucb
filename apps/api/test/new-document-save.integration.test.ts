import { createHash, randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  DraftPreviewData,
  SavedNewDocumentDraftData,
  WorkSummary,
} from "@nucb/contracts";

dotenv.config({
  path: resolve(dirname(fileURLToPath(import.meta.url)), "../../../.env"),
  quiet: true,
});

describe.runIf(process.env.RUN_INTEGRATION === "1")(
  "saving manually authored new documents",
  () => {
    let prisma: typeof import("@nucb/database").prisma;
    let app: Awaited<ReturnType<typeof import("../src/app.js").buildApp>>;
    const users = [randomUUID(), randomUUID()];
    const tokens = users.map(() => randomUUID());
    const draftIds: string[] = [];
    const documentIds: string[] = [];
    const headers = (user = 0) => ({ cookie: `nucb_session=${tokens[user]}` });
    const title = `Saved new document ${randomUUID()}`;

    beforeAll(async () => {
      ({ prisma } = await import("@nucb/database"));
      app = (await import("../src/app.js")).buildApp();
      for (const [index, id] of users.entries()) {
        await prisma.user.create({
          data: {
            id,
            displayName: `Manual writer ${index}`,
            email: `${id}@example.test`,
            passwordHash: "test-only",
            emailVerifiedAt: new Date(),
          },
        });
        await prisma.webSession.create({
          data: {
            userId: id,
            tokenHash: createHash("sha256").update(tokens[index]).digest("hex"),
            expiresAt: new Date(Date.now() + 600000),
          },
        });
      }
    });
    afterAll(async () => {
      await app.close();
      await prisma.draft.deleteMany({ where: { id: { in: draftIds } } });
      await prisma.document.deleteMany({ where: { id: { in: documentIds } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
      await prisma.$disconnect();
    });
    async function save(contentMyst: string) {
      const result = await app.inject({
        method: "POST",
        url: "/api/v1/documents/drafts",
        headers: headers(),
        payload: { documentType: "definition", contentMyst },
      });
      expect(result.statusCode, result.body).toBe(201);
      expect(result.headers["cache-control"]).toContain("no-store");
      const saved = result.json<SavedNewDocumentDraftData>();
      draftIds.push(saved.draftGuid);
      documentIds.push(saved.docGuid);
      return saved;
    }
    async function preview(saved: SavedNewDocumentDraftData) {
      const response = await app.inject({
        method: "GET",
        url: `/api/v1${saved.href}`,
        headers: headers(),
      });
      expect(response.statusCode, response.body).toBe(200);
      return response.json<DraftPreviewData>();
    }
    async function publish(
      saved: SavedNewDocumentDraftData,
      workspaceRevision: number,
    ) {
      return app.inject({
        method: "POST",
        url: `/api/v1${saved.href}/accept`,
        headers: headers(),
        payload: { workspaceRevision },
      });
    }

    it("saves privately, survives reopening, appears in Your work, and publishes only on explicit acceptance", async () => {
      const content = `# ${title}\n\nStill writing this definition.\n`;
      const saved = await save(content);
      expect(
        await prisma.document.count({ where: { id: saved.docGuid } }),
      ).toBe(0);
      expect(
        await prisma.documentRevision.count({
          where: { documentId: saved.docGuid },
        }),
      ).toBe(0);
      expect(
        await prisma.documentChangeProposal.count({
          where: { draftId: saved.draftGuid },
        }),
      ).toBe(0);
      const stored = await prisma.draft.findUniqueOrThrow({
        where: { id: saved.draftGuid },
        include: { candidates: true, documentRevisions: true },
      });
      expect(stored).toMatchObject({
        assignedTo: users[0],
        createdBy: users[0],
        status: "in_progress",
        reviewStatus: "saved",
        expiresAt: null,
      });
      expect(stored.candidates[0]).toMatchObject({
        contentMyst: content,
        lastEditorType: "user",
        lastEditorUserId: users[0],
      });
      expect(stored.documentRevisions).toHaveLength(1);
      const initial = await preview(saved);
      expect(initial.documents[0]).toMatchObject({
        title,
        contentMyst: content,
        operation: "create",
        acceptAction: "publish",
      });
      const work = await app.inject({
        method: "GET",
        url: "/api/v1/home/work?filter=drafts",
        headers: headers(),
      });
      expect(work.json<{ items: WorkSummary[] }>().items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: saved.draftGuid,
            href: saved.href,
            label: "New document draft",
            reviewStatus: "saved",
          }),
        ]),
      );
      const publications = await app.inject({
        method: "GET",
        url: `/api/v1/home/publications?q=${encodeURIComponent(title)}`,
        headers: headers(),
      });
      expect(publications.json().items).toEqual([]);
      const denied = await app.inject({
        method: "GET",
        url: `/api/v1${saved.href}`,
        headers: headers(1),
      });
      expect(denied.statusCode).toBe(404);
      const otherWork = await app.inject({
        method: "GET",
        url: "/api/v1/home/work",
        headers: headers(1),
      });
      expect(otherWork.json().items).toEqual([]);

      const accepted = await publish(saved, initial.workspaceRevision);
      expect(accepted.statusCode, accepted.body).toBe(200);
      expect(accepted.json().proposals[0].autoAccepted).toBe(true);
      expect(
        await prisma.document.findUniqueOrThrow({
          where: { id: saved.docGuid },
        }),
      ).toMatchObject({
        documentType: "definition",
        title,
        contentMyst: content,
        createdBy: users[0],
        currentRevisionNumber: 1,
      });
      const retry = await publish(saved, initial.workspaceRevision);
      expect(retry.statusCode, retry.body).toBe(200);
      expect(
        await prisma.documentRevision.count({
          where: { documentId: saved.docGuid },
        }),
      ).toBe(1);
    });

    it("preserves incomplete source and concurrency checks while enforcing validation at publication", async () => {
      const saved = await save("An unfinished paragraph without a title.\n");
      const initial = await preview(saved);
      expect(initial.documents[0].title).toBe("Untitled draft");
      const invalidPublish = await publish(saved, initial.workspaceRevision);
      expect(invalidPublish.statusCode).toBe(400);
      expect(
        await prisma.document.count({ where: { id: saved.docGuid } }),
      ).toBe(0);
      const sourceUrl = `/api/v1${saved.href}/documents/${saved.docGuid}`;
      const edit = await app.inject({
        method: "PUT",
        url: sourceUrl,
        headers: headers(),
        payload: {
          revision: 1,
          contentMyst: "Still unfinished, with no heading.\n",
        },
      });
      expect(edit.statusCode, edit.body).toBe(200);
      const stale = await app.inject({
        method: "PUT",
        url: sourceUrl,
        headers: headers(),
        payload: { revision: 1, contentMyst: "Stale content.\n" },
      });
      expect(stale.statusCode).toBe(412);
      expect((await preview(saved)).documents[0].contentMyst).toBe(
        "Still unfinished, with no heading.\n",
      );
      const ready = `# Finished ${title}\n\nReady to share.\n`;
      const finalEdit = await app.inject({
        method: "PUT",
        url: sourceUrl,
        headers: headers(),
        payload: { revision: 2, contentMyst: ready },
      });
      expect(finalEdit.statusCode, finalEdit.body).toBe(200);
      const accepted = await publish(saved, finalEdit.json().workspaceRevision);
      expect(accepted.statusCode, accepted.body).toBe(200);
      expect(accepted.json().proposals[0].autoAccepted).toBe(true);
      expect(
        (
          await prisma.document.findUniqueOrThrow({
            where: { id: saved.docGuid },
          })
        ).contentMyst,
      ).toBe(ready);
    });

    it("requires authentication and an available document type", async () => {
      const anonymous = await app.inject({
        method: "POST",
        url: "/api/v1/documents/drafts",
        payload: { documentType: "definition", contentMyst: "" },
      });
      expect(anonymous.statusCode).toBe(401);
      const disabledType = await app.inject({
        method: "POST",
        url: "/api/v1/documents/drafts",
        headers: headers(),
        payload: { documentType: "protocol", contentMyst: "" },
      });
      expect(disabledType.statusCode).toBe(400);
      expect(disabledType.json().code).toBe("DOCUMENT_TYPE_UNAVAILABLE");
    });
  },
);
