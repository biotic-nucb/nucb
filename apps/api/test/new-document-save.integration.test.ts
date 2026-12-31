import { createHash, randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type {
  DraftPreviewData,
  SavedNewDocumentDraftData,
  WorkSummary,
} from "@nucb/contracts";

dotenv.config({
  path: resolve(dirname(fileURLToPath(import.meta.url)), "../../../.env"),
  quiet: true,
});

vi.mock("../src/auth/email.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/auth/email.js")>()),
  sendDraftInvitationEmail: vi.fn().mockResolvedValue({ status: "sent" }),
}));

describe.runIf(process.env.RUN_INTEGRATION === "1")(
  "saving manually authored new documents",
  () => {
    let prisma: typeof import("@nucb/database").prisma;
    let app: Awaited<ReturnType<typeof import("../src/app.js").buildApp>>;
    const users = [randomUUID(), randomUUID()];
    const tokens = users.map(() => randomUUID());
    const inviteEmail = `draft-invite-${randomUUID()}@example.test`;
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
      await prisma.accessChangeEmail.deleteMany({
        where: { resourceId: { in: draftIds } },
      });
      await prisma.draft.deleteMany({ where: { id: { in: draftIds } } });
      await prisma.document.deleteMany({ where: { id: { in: documentIds } } });
      await prisma.user.deleteMany({
        where: { OR: [{ id: { in: users } }, { email: inviteEmail }] },
      });
      await prisma.$disconnect();
    });
    async function save(contentMyst: string, isPublic?: boolean) {
      const result = await app.inject({
        method: "POST",
        url: "/api/v1/documents/drafts",
        headers: headers(),
        payload: { documentType: "definition", contentMyst, isPublic },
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
        isPublic: false,
      });
      const retry = await publish(saved, initial.workspaceRevision);
      expect(retry.statusCode, retry.body).toBe(200);
      expect(
        await prisma.documentRevision.count({
          where: { documentId: saved.docGuid },
        }),
      ).toBe(1);
    });

    it("publishes a new document directly as public when selected", async () => {
      const created = await app.inject({
        method: "POST",
        url: "/api/v1/documents",
        headers: headers(),
        payload: {
          slug: `public-${randomUUID()}`,
          documentType: "definition",
          contentMyst: "# Public from the new document page",
          isPublic: true,
        },
      });
      expect(created.statusCode, created.body).toBe(201);
      const { id } = created.json();
      documentIds.push(id);
      expect(created.json()).toMatchObject({ isPublic: true });
      const otherView = await app.inject({
        url: `/api/v1/documents/${id}`,
        headers: headers(1),
      });
      expect(otherView.statusCode, otherView.body).toBe(200);
      expect(otherView.json()).toMatchObject({ isPublic: true });
    });

    it("keeps the public choice through a saved draft and applies it on publication", async () => {
      const saved = await save("# Public after publication", true);
      const reopened = await preview(saved);
      expect(reopened.documents[0]).toMatchObject({ publishPublicly: true });
      const sourceUrl = `/documents/${saved.docGuid}.md`;
      expect((await app.inject({ url: sourceUrl })).statusCode).toBe(404);

      const accepted = await publish(saved, reopened.workspaceRevision);
      expect(accepted.statusCode, accepted.body).toBe(200);
      expect(accepted.json().proposals[0].autoAccepted).toBe(true);
      const visible = await app.inject({ url: sourceUrl });
      expect(visible.statusCode, visible.body).toBe(200);
      expect(visible.body).toBe("# Public after publication");
    });

    it("lets the draft requester change publication visibility without editing the source", async () => {
      const saved = await save("# Change visibility in preview", true);
      const before = await preview(saved);
      const visibilityUrl = `/api/v1${saved.href}/documents/${saved.docGuid}/visibility`;
      const changeVisibility = (isPublic: boolean, user = 0) =>
        app.inject({
          method: "PATCH",
          url: visibilityUrl,
          headers: headers(user),
          payload: { isPublic },
        });

      expect((await changeVisibility(false, 1)).statusCode).toBe(404);
      const changed = await changeVisibility(false);
      expect(changed.statusCode, changed.body).toBe(200);
      expect(changed.json()).toEqual({ isPublic: false });
      expect((await publish(saved, before.workspaceRevision)).statusCode).toBe(
        409,
      );
      expect((await changeVisibility(false)).statusCode).toBe(200);

      const latest = await preview(saved);
      expect(latest.workspaceRevision).toBe(before.workspaceRevision + 1);
      expect(latest.documents[0]).toMatchObject({
        publishPublicly: false,
        contentMyst: before.documents[0].contentMyst,
        revision: before.documents[0].revision,
      });
      const published = await publish(saved, latest.workspaceRevision);
      expect(published.statusCode, published.body).toBe(200);
      expect(published.json().proposals[0].autoAccepted).toBe(true);
      expect(
        (await app.inject({ url: `/documents/${saved.docGuid}.md` }))
          .statusCode,
      ).toBe(404);
      expect((await changeVisibility(true)).statusCode).toBe(409);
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

    it("lets invited owners edit immediately and carries current grants into publication", async () => {
      const saved = await save(`# Shared ${title}\n\nInitial source.\n`);
      const previewUrl = `/api/v1${saved.href}`;
      const ownersUrl = `/api/v1/editorial-drafts/${saved.draftGuid}/owners`;
      const sourceUrl = `${previewUrl}/documents/${saved.docGuid}`;
      const other = headers(1);
      const owner = headers();
      const addUser = () =>
        app.inject({
          method: "POST",
          url: ownersUrl,
          headers: owner,
          payload: { userId: users[1] },
        });
      const revokeUser = () =>
        app.inject({
          method: "DELETE",
          url: `${ownersUrl}/users/${users[1]}`,
          headers: owner,
        });
      const otherPreview = () =>
        app.inject({ url: previewUrl, headers: other });
      const readWork = (ownedOnly = false) =>
        app.inject({
          url: `/api/v1/home/work?filter=drafts${ownedOnly ? "&ownedOnly=true" : ""}`,
          headers: other,
        });

      expect((await otherPreview()).statusCode).toBe(404);
      const added = await addUser();
      expect(added.statusCode, added.body).toBe(201);
      const shared = await otherPreview();
      expect(shared.statusCode, shared.body).toBe(200);
      expect(shared.json()).toMatchObject({
        canManage: false,
        draftOwnership: {
          requesterId: users[0],
          owners: [{ userId: users[0] }, { userId: users[1] }],
        },
      });
      expect((await readWork()).json().items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: saved.draftGuid,
            href: saved.href,
            sharedWithYou: true,
          }),
        ]),
      );
      expect((await readWork(true)).json().items).toEqual([]);
      expect(
        (
          await app.inject({
            method: "POST",
            url: ownersUrl,
            headers: other,
            payload: { userId: users[0] },
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await app.inject({
            method: "POST",
            url: `${previewUrl}/discard`,
            headers: other,
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await app.inject({
            method: "POST",
            url: `${previewUrl}/accept`,
            headers: other,
            payload: { workspaceRevision: shared.json().workspaceRevision },
          })
        ).statusCode,
      ).toBe(404);

      const contentMyst = `# Shared ${title}\n\nEdited by the invited owner.\n`;
      const change = await app.inject({
        method: "PUT",
        url: sourceUrl,
        headers: other,
        payload: { contentMyst, revision: 1 },
      });
      expect(change.statusCode, change.body).toBe(200);
      const updated = await preview(saved);
      expect(updated.documents[0]).toMatchObject({
        contentMyst,
        lastEditor: { type: "user", userId: users[1] },
      });
      expect(
        await prisma.document.count({ where: { id: saved.docGuid } }),
      ).toBe(0);

      expect((await revokeUser()).statusCode).toBe(204);
      expect((await otherPreview()).statusCode).toBe(404);
      expect((await readWork()).json().items).toEqual([]);
      expect(
        (
          await app.inject({
            method: "PUT",
            url: sourceUrl,
            headers: other,
            payload: { contentMyst: "Revoked writer", revision: 2 },
          })
        ).statusCode,
      ).toBe(404);

      const group = await prisma.userGroup.create({
        data: {
          name: `Draft editors ${randomUUID()}`,
          users: { connect: { id: users[1] } },
        },
      });
      try {
        const addGroup = await app.inject({
          method: "POST",
          url: ownersUrl,
          headers: owner,
          payload: { groupId: group.id },
        });
        expect(addGroup.statusCode, addGroup.body).toBe(201);
        expect((await otherPreview()).statusCode).toBe(200);
        expect((await readWork()).json().items).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: saved.draftGuid }),
          ]),
        );
        const result = await publish(saved, updated.workspaceRevision);
        expect(result.statusCode, result.body).toBe(200);
        expect(result.json().proposals[0].autoAccepted).toBe(true);
        const published = await app.inject({
          url: `/api/v1/documents/${saved.docGuid}`,
          headers: other,
        });
        expect(published.json()).toMatchObject({
          contentMyst,
          canEditDirectly: true,
        });
        expect(
          await prisma.documentOwner.findMany({
            where: { documentId: saved.docGuid },
            select: { userId: true },
          }),
        ).toEqual([{ userId: users[0] }]);
        expect(
          await prisma.documentGroupOwner.findMany({
            where: { documentId: saved.docGuid },
            select: { groupId: true },
          }),
        ).toEqual([{ groupId: group.id }]);
      } finally {
        await prisma.userGroup.delete({ where: { id: group.id } });
      }
    });

    it("gives an email invitee edit access as soon as they set up their account", async () => {
      const saved = await save("# Email invitation\n\nUnpublished source.\n");
      const ownersUrl = `/api/v1/editorial-drafts/${saved.draftGuid}/owners`;
      const invite = await app.inject({
        method: "POST",
        url: `${ownersUrl}/invitations`,
        headers: headers(),
        payload: { email: inviteEmail },
      });
      expect(invite.statusCode, invite.body).toBe(200);
      expect(invite.json().owner.pending).toBe(true);
      const { sendDraftInvitationEmail } = await import("../src/auth/email.js");
      const email = vi.mocked(sendDraftInvitationEmail).mock.lastCall;
      expect(email?.[0]).toBe(inviteEmail);
      expect(email?.[4]).toBe(saved.draftGuid);
      const registered = await app.inject({
        method: "POST",
        url: "/api/v1/auth/accept-invitation",
        payload: {
          token: email?.[2],
          displayName: `Draft writer ${randomUUID().slice(0, 8)}`,
          password: "a unique test password",
        },
      });
      expect(registered.statusCode, registered.body).toBe(200);
      const cookie = String(registered.headers["set-cookie"]).split(";")[0]!;
      const recipient = { cookie };
      const draftUrl = `/api/v1${saved.href}`;
      const edit = await app.inject({
        method: "PUT",
        url: `${draftUrl}/documents/${saved.docGuid}`,
        headers: recipient,
        payload: {
          revision: 1,
          contentMyst: "# Email invitation\n\nShared edit.\n",
        },
      });
      expect(edit.statusCode, edit.body).toBe(200);

      const released = await publish(saved, edit.json().workspaceRevision);
      expect(released.statusCode, released.body).toBe(200);
      expect(released.json().proposals[0].autoAccepted).toBe(true);
      const published = await app.inject({ url: draftUrl, headers: recipient });
      expect(published.statusCode, published.body).toBe(409);
      expect(published.json()).toMatchObject({
        code: "DRAFT_PUBLISHED",
        documentId: saved.docGuid,
      });
      const doc = await app.inject({
        url: `/api/v1/documents/${saved.docGuid}`,
        headers: recipient,
      });
      expect(doc.json()).toMatchObject({ canEditDirectly: true });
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
