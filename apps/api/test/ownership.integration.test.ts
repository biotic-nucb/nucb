import { randomUUID, createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { InjectOptions } from "fastify";
import { createUserGroup, prisma, updateUserGroup } from "@nucb/database";
import { buildApp } from "../src/app.js";
import {
  createDraft,
  draftAcceptActions,
  acceptProtocolProposal,
  stageDocumentAsset,
  createProposalEdit,
  stageEditDocument,
  commitProposalEdit,
} from "../src/modules/protocol/service.js";
import { createTrustedChangeProposal } from "../src/modules/documents/proposals.js";
import {
  MemoryAssetStore,
  setAssetStoreForTests,
} from "../src/modules/assets/store.js";
import type { Principal } from "../src/auth/principal.js";

import { sendDocumentInvitationEmail } from "../src/auth/email.js";

vi.mock("../src/auth/email.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/auth/email.js")>()),
  sendDocumentInvitationEmail: vi.fn(),
}));

const integration = describe.runIf(process.env.RUN_INTEGRATION === "1");
integration("equal document owners and access changes", () => {
  const app = buildApp();
  const ids = Array.from({ length: 4 }, () => randomUUID());
  const emails = ids.map((id) => `${id}@ownership.test`);
  const inviteEmail = `invitee-${randomUUID()}@ownership.test`;
  const cookies: string[] = [];
  const documents: string[] = [];
  const groups: string[] = [];
  const drafts: string[] = [];
  const assetIds: string[] = [];
  const principal = (index: number): Principal => ({
    userId: ids[index]!,
    displayName: `Owner ${index}`,
    channel: "web",
    scopes: new Set(),
  });
  const request = (index: number, options: InjectOptions) =>
    app.inject({
      ...options,
      headers: { cookie: cookies[index], ...options.headers },
    });
  const source = "# Shared document\n\nOriginal source.\n";
  const setPublic = (index: number, id: string, isPublic: boolean) =>
    request(index, {
      method: "PATCH",
      url: `/api/v1/documents/${id}/visibility`,
      payload: { isPublic },
    });
  async function createDocument({ isPublic = true } = {}) {
    const result = await request(0, {
      method: "POST",
      url: "/api/v1/documents",
      payload: {
        slug: `ownership-${randomUUID()}`,
        documentType: "component",
        contentMyst: source,
      },
    });
    expect(result.statusCode, result.body).toBe(201);
    const document = result.json();
    documents.push(document.id);
    if (isPublic) {
      const visibility = await setPublic(0, document.id, true);
      expect(visibility.statusCode, visibility.body).toBe(200);
    }
    return document;
  }
  async function share(documentId: string, from = 0, to = 1) {
    return request(from, {
      method: "POST",
      url: `/api/v1/documents/${documentId}/owners`,
      payload: { identifier: emails[to]!.toUpperCase() },
    });
  }
  async function coown(documentId: string) {
    const added = await share(documentId);
    expect(added.statusCode, added.body).toBe(201);
    return added.json();
  }
  async function shareWithGroup(documentId: string) {
    const nested = await createUserGroup({
      name: `Nested owners ${randomUUID()}`,
      userIds: [ids[1]!],
    });
    const group = await createUserGroup({
      name: `Document owners ${randomUUID()}`,
      userIds: [ids[3]!],
      groupIds: [nested.id],
    });
    groups.push(nested.id, group.id);
    await updateUserGroup({ id: nested.id }, { groupIds: [group.id] });
    const grant = (
      actor: number,
      payload: { name: string } | { groupId: string },
    ) =>
      request(actor, {
        method: "POST",
        url: `/api/v1/documents/${documentId}/owners/groups`,
        payload,
      });
    expect((await grant(1, { groupId: group.id })).statusCode).toBe(403);
    const shared = await grant(0, { name: group.name });
    expect(shared.statusCode, shared.body).toBe(201);
    expect(shared.json()).toEqual({
      groupId: group.id,
      displayName: group.name,
    });
    expect((await grant(1, { groupId: group.id })).statusCode).toBe(201);
    expect(
      await prisma.documentGroupOwner.count({ where: { documentId } }),
    ).toBe(1);
    expect(
      await prisma.documentGroupOwner.findFirstOrThrow({
        where: { documentId },
      }),
    ).toMatchObject({ addedBy: ids[0] });
    return { group, nested };
  }
  beforeAll(async () => {
    setAssetStoreForTests(new MemoryAssetStore());
    for (let i = 0; i < ids.length; i++) {
      await prisma.user.create({
        data: {
          id: ids[i],
          email: emails[i],
          displayName: `Owner ${i}`,
          passwordHash: "test",
          emailVerifiedAt: new Date(),
        },
      });
      const token = randomUUID();
      cookies.push(`nucb_session=${token}`);
      await prisma.webSession.create({
        data: {
          tokenHash: createHash("sha256").update(token).digest("hex"),
          userId: ids[i]!,
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });
    }
  });
  afterAll(async () => {
    await app.close();
    await prisma.accessChangeEmail.deleteMany({
      where: { recipient: { in: [...emails, inviteEmail] } },
    });
    await prisma.draft.deleteMany({ where: { id: { in: drafts } } });
    await prisma.assetReference.deleteMany({
      where: { documentId: { in: documents } },
    });
    await prisma.asset.deleteMany({ where: { id: { in: assetIds } } });
    await prisma.document.deleteMany({ where: { id: { in: documents } } });
    await prisma.userGroup.deleteMany({ where: { id: { in: groups } } });
    await prisma.proposalEdit.deleteMany({ where: { createdBy: { in: ids } } });
    await prisma.user.deleteMany({
      where: { OR: [{ id: { in: ids } }, { email: inviteEmail }] },
    });
    setAssetStoreForTests(undefined);
  });

  it("keeps new documents private and lets co-owners change visibility", async () => {
    const document = await createDocument({ isPublic: false });
    expect(document).toMatchObject({ isPublic: false, currentVersion: 1 });
    const { id } = document;
    const url = `/api/v1/documents/${id}`;
    const raw = `/documents/${id}.md`;
    const history = `/documents/${id}/versions/1/${id}.md`;
    const paths = [url, `${url}/revisions`, `${url}/comments`, raw, history];
    for (const path of paths) {
      expect((await request(0, { url: path })).statusCode, path).toBe(200);
      expect((await request(2, { url: path })).statusCode, path).toBe(404);
    }
    expect((await app.inject({ url: raw })).statusCode).toBe(404);
    expect((await app.inject({ url: history })).statusCode).toBe(404);
    for (const path of ["/api/v1/documents", "/api/v1/home/publications"]) {
      const owned = await request(0, { url: path });
      const unrelated = await request(2, { url: path });
      expect(owned.json().items).toEqual(
        expect.arrayContaining([expect.objectContaining({ id })]),
      );
      expect(unrelated.json().items).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ id })]),
      );
    }

    await coown(id);
    expect((await setPublic(1, id, true)).json()).toEqual({ isPublic: true });
    expect((await request(2, { url })).json()).toMatchObject({
      isPublic: true,
      currentVersion: 1,
    });
    expect((await setPublic(2, id, false)).statusCode).toBe(403);
    const published = await app.inject({ url: raw });
    expect(published.statusCode).toBe(200);
    expect(published.headers["cache-control"]).toBe("private, no-store");
    expect((await app.inject({ url: history })).statusCode).toBe(200);

    expect((await setPublic(1, id, false)).json()).toEqual({ isPublic: false });
    expect((await app.inject({ url: raw })).statusCode).toBe(404);
    expect((await app.inject({ url: history })).statusCode).toBe(404);
    expect((await request(1, { url })).json()).toMatchObject({
      isPublic: false,
      currentVersion: 1,
    });
  });

  it("resolves one owner field and lists each effective owner once in name order", async () => {
    const document = await createDocument();
    const root = await createUserGroup({
      name: `Publishing group ${randomUUID()}`,
      userIds: [ids[1]!],
    });
    const child = await createUserGroup({
      name: "Owner 2",
      userIds: [ids[0]!, ids[1]!],
    });
    groups.push(root.id, child.id);
    await updateUserGroup({ id: root.id }, { groupIds: [child.id] });
    await updateUserGroup({ id: child.id }, { groupIds: [root.id] });
    const owners = `/api/v1/documents/${document.id}/owners`;
    const add = (identifier: string) =>
      request(0, { method: "POST", url: owners, payload: { identifier } });
    const everyone = (actor: number) =>
      request(actor, { method: "GET", url: `${owners}/everyone` });

    expect((await add("Owner 2")).json().code).toBe("OWNER_TARGET_AMBIGUOUS");
    const matches = await request(0, {
      method: "GET",
      url: `${owners}/candidates?q=Owner%202`,
    });
    expect(matches.json().items).toEqual([
      { userId: ids[2], displayName: "Owner 2" },
      { groupId: child.id, displayName: child.name },
    ]);
    expect((await add(` ${root.name} `)).json()).toEqual({
      kind: "group",
      owner: { groupId: root.id, displayName: root.name },
    });
    expect((await everyone(2)).statusCode).toBe(403);
    const byEmail = await add(emails[2]!.toUpperCase());
    expect(byEmail.statusCode, byEmail.body).toBe(201);
    expect(byEmail.json()).toMatchObject({
      kind: "user",
      owner: { userId: ids[2] },
    });
    const byName = await add(" owner   3 ");
    expect(byName.statusCode, byName.body).toBe(201);
    expect(byName.json()).toMatchObject({
      kind: "user",
      owner: { userId: ids[3] },
    });
    expect((await add("missing name")).statusCode).toBe(404);

    const people = await everyone(1);
    expect(people.statusCode, people.body).toBe(200);
    expect(people.json()).toEqual({
      items: ids.map((userId, index) => ({
        userId,
        displayName: `Owner ${index}`,
      })),
    });
    expect((await everyone(2)).json()).toEqual(people.json());
  });

  it("looks up usernames or emails for owners without exposing email addresses or adding the wrong account", async () => {
    const document = await createDocument();
    const username = `Autocomplete-${ids[1]}`;
    await prisma.user.update({
      where: { id: ids[1] },
      data: { displayName: username },
    });
    const search = (q: string, as = 0) =>
      request(as, {
        method: "GET",
        url: `/api/v1/documents/${document.id}/owners/candidates?q=${encodeURIComponent(q)}`,
      });
    try {
      const byName = await search(username.toLowerCase().slice(0, -3));
      expect(byName.statusCode, byName.body).toBe(200);
      expect(byName.json().items).toEqual([
        { userId: ids[1], displayName: username },
      ]);
      const byEmail = await search(emails[2]!.slice(0, -5).toUpperCase());
      expect(byEmail.json().items).toEqual([
        { userId: ids[2], displayName: "Owner 2" },
      ]);
      expect((await search(emails[0]!)).json().items).toEqual([]);
      expect((await search("%")).json().items).toEqual([]);
      expect((await search("_")).json().items).toEqual([]);
      expect((await search(" ")).json().items).toEqual([]);
      expect((await search(username, 1)).statusCode).toBe(403);
      expect(
        (
          await app.inject({
            method: "GET",
            url: `/api/v1/documents/${document.id}/owners/candidates?q=owner`,
          })
        ).statusCode,
      ).toBe(401);
      const added = await request(0, {
        method: "POST",
        url: `/api/v1/documents/${document.id}/owners`,
        payload: { userId: ids[1] },
      });
      expect(added.statusCode, added.body).toBe(201);
      expect(added.json().owner).toEqual({
        userId: ids[1],
        displayName: username,
      });
      expect((await search(username)).json().items).toEqual([]);
      await prisma.user.update({
        where: { id: ids[3] },
        data: { disabledAt: new Date() },
      });
      expect((await search(emails[3]!)).json().items).toEqual([]);
      expect(
        (
          await request(0, {
            method: "POST",
            url: `/api/v1/documents/${document.id}/owners`,
            payload: { userId: ids[3] },
          })
        ).statusCode,
      ).toBe(404);
      await prisma.user.update({
        where: { id: ids[3] },
        data: { disabledAt: null, passwordHash: null },
      });
      expect((await search(emails[3]!)).json().items).toEqual([]);
      const both = await request(0, {
        method: "POST",
        url: `/api/v1/documents/${document.id}/owners`,
        payload: { userId: ids[2], identifier: emails[1] },
      });
      expect(both.statusCode, both.body).toBe(400);
      const empty = await request(0, {
        method: "POST",
        url: `/api/v1/documents/${document.id}/owners`,
        payload: {},
      });
      expect(empty.statusCode).toBe(400);
      expect(
        (
          await request(0, {
            method: "DELETE",
            url: `/api/v1/documents/${document.id}`,
          })
        ).statusCode,
      ).toBe(204);
      expect((await search(username)).statusCode).toBe(404);
    } finally {
      await prisma.user.update({
        where: { id: ids[1] },
        data: { displayName: "Owner 1" },
      });
      await prisma.user.update({
        where: { id: ids[3] },
        data: { disabledAt: null, passwordHash: "test" },
      });
    }
  });

  it("persists an invited owner before signup and activates their existing grant when they register", async () => {
    const mail = vi
      .mocked(sendDocumentInvitationEmail)
      .mockResolvedValue({ status: "sent" });
    const document = await createDocument();
    const url = `/api/v1/documents/${document.id}`;
    const confirm = (actor = 0) =>
      request(actor, {
        method: "POST",
        url: `${url}/owners/invitations`,
        payload: { email: inviteEmail.toUpperCase() },
      });
    const lookup = () =>
      prisma.user.findUnique({
        where: { email: inviteEmail },
        include: { invitation: true },
      });
    const start = await request(0, {
      method: "POST",
      url: `${url}/owners`,
      payload: { identifier: inviteEmail },
    });
    expect(start.statusCode).toBe(409);
    expect(start.json().code).toBe("DOCUMENT_INVITE_REQUIRED");
    expect(await lookup()).toBeNull();
    expect((await confirm(1)).statusCode).toBe(403);
    expect(await lookup()).toBeNull();
    expect(mail).not.toHaveBeenCalled();

    mail.mockRejectedValueOnce(new Error("Test transport failure"));
    expect((await confirm()).statusCode).toBe(503);
    const pending = await lookup();
    expect(pending).toMatchObject({
      passwordHash: null,
      invitation: { sentAt: null },
    });
    const member = {
      userId: pending!.id,
      displayName: pending!.displayName,
      pending: true,
    };
    const owners = () => request(0, { method: "GET", url: `${url}/owners` });
    const pendingOwners = (await owners()).json().owners;
    expect(pendingOwners).toContainEqual(member);
    expect(
      (
        await request(0, {
          method: "DELETE",
          url: `${url}/owners/users/${ids[0]}`,
        })
      ).json().code,
    ).toBe("LAST_DOCUMENT_OWNER");
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/login",
          payload: {
            email: inviteEmail,
            password: "a unique test password",
          },
        })
      ).statusCode,
    ).toBe(401);

    const sent = await confirm();
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.json()).toEqual({ kind: "user", owner: member });
    const token = mail.mock.lastCall?.[2];
    expect(mail.mock.lastCall?.[4]).toBe(document.id);
    expect(mail.mock.lastCall?.slice(0, 2)).toEqual([
      inviteEmail,
      "Shared document",
    ]);
    expect((await lookup())?.invitation?.sentAt).toBeInstanceOf(Date);
    expect((await confirm()).statusCode).toBe(200);
    expect(mail).toHaveBeenCalledTimes(2);
    expect(
      await prisma.accessChangeEmail.count({
        where: { resourceId: document.id, recipient: inviteEmail },
      }),
    ).toBe(0);

    const registered = await app.inject({
      method: "POST",
      url: "/api/v1/auth/accept-invitation",
      payload: {
        token,
        displayName: "Registered document owner",
        password: "a unique test password",
      },
    });
    expect(registered.statusCode, registered.body).toBe(200);
    expect(registered.json().id).toBe(pending!.id);
    const cookie = String(registered.headers["set-cookie"]).split(";")[0]!;
    const liveDoc = await app.inject({
      method: "GET",
      url,
      headers: { cookie },
    });
    expect(liveDoc.json().canEditDirectly).toBe(true);
    expect((await owners()).json().owners).toContainEqual({
      userId: pending!.id,
      displayName: "Registered document owner",
    });
    expect(
      await prisma.documentOwner.count({
        where: { documentId: document.id, userId: pending!.id },
      }),
    ).toBe(1);
  });

  it("grants access immediately, records the grantor once, and preserves document attribution", async () => {
    const document = await createDocument();
    expect(document.owners).toEqual([
      { userId: ids[0], displayName: "Owner 0" },
    ]);
    const added = await Promise.all([share(document.id), share(document.id)]);
    expect(added.map((result) => result.statusCode).sort()).toEqual([201, 409]);
    const current = await request(1, {
      method: "GET",
      url: `/api/v1/documents/${document.id}`,
    });
    expect(current.json()).toMatchObject({
      canEditDirectly: true,
      owners: [
        { userId: ids[0], displayName: "Owner 0" },
        { userId: ids[1], displayName: "Owner 1" },
      ],
    });
    expect(
      (await prisma.document.findUniqueOrThrow({ where: { id: document.id } }))
        .createdBy,
    ).toBe(ids[0]);
    expect(
      await prisma.documentOwner.findUniqueOrThrow({
        where: {
          documentId_userId: { documentId: document.id, userId: ids[1]! },
        },
      }),
    ).toMatchObject({ addedBy: ids[0] });
    expect((await share(document.id, 1, 2)).statusCode).toBe(201);
    expect((await share(document.id, 1, 0)).statusCode).toBe(409);
    const details = await request(1, {
      method: "GET",
      url: `/api/v1/documents/${document.id}/owners`,
    });
    expect(details.json()).not.toHaveProperty("invitations");
    expect(
      await prisma.accessChangeEmail.count({
        where: {
          resourceId: document.id,
          recipient: emails[1],
          kind: "document_added",
        },
      }),
    ).toBe(1);
  });

  it("notifies direct grant removals once, skips group grants, and protects the last owner", async () => {
    const document = await createDocument();
    const path = `/api/v1/documents/${document.id}/owners`;
    const remove = (actor: number, suffix: string) =>
      request(actor, { method: "DELETE", url: `${path}/${suffix}` });
    expect((await remove(0, `users/${ids[0]}`)).json().code).toBe(
      "LAST_DOCUMENT_OWNER",
    );
    const { group } = await shareWithGroup(document.id);
    expect((await share(document.id)).statusCode).toBe(201);
    expect((await remove(2, `users/${ids[1]}`)).statusCode).toBe(403);
    expect((await remove(0, `users/${ids[1]}`)).statusCode).toBe(204);
    expect((await remove(0, `users/${ids[1]}`)).statusCode).toBe(204);
    const stillOwner = await request(1, {
      method: "GET",
      url: `/api/v1/documents/${document.id}`,
    });
    expect(stillOwner.json().canEditDirectly).toBe(true);
    expect((await setPublic(1, document.id, false)).json()).toEqual({
      isPublic: false,
    });
    expect(
      (await request(2, { url: `/api/v1/documents/${document.id}` }))
        .statusCode,
    ).toBe(404);
    const groupLibrary = await request(1, { url: "/api/v1/home/publications" });
    expect(groupLibrary.json().items).toContainEqual(
      expect.objectContaining({ id: document.id }),
    );
    expect((await setPublic(1, document.id, true)).json()).toEqual({
      isPublic: true,
    });
    expect((await remove(0, `groups/${group.id}`)).statusCode).toBe(204);
    const noLongerOwner = await request(1, {
      method: "GET",
      url: `/api/v1/documents/${document.id}`,
    });
    expect(noLongerOwner.json().canEditDirectly).toBe(false);
    expect(
      await prisma.accessChangeEmail.findMany({
        where: { resourceId: document.id },
        select: { kind: true, recipient: true },
        orderBy: { id: "asc" },
      }),
    ).toEqual([
      { kind: "document_added", recipient: emails[1] },
      { kind: "document_removed", recipient: emails[1] },
    ]);
  });

  it("denies grants, publishing, review, deletion and uploads to nonowners", async () => {
    const document = await createDocument();
    expect((await share(document.id, 1, 2)).statusCode).toBe(403);
    expect(
      (
        await request(1, {
          method: "PATCH",
          url: `/api/v1/documents/${document.id}`,
          payload: { baseRevision: 1, contentMyst: source + "\nChange\n" },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await request(1, {
          method: "DELETE",
          url: `/api/v1/documents/${document.id}`,
        })
      ).statusCode,
    ).toBe(403);
    await expect(
      stageDocumentAsset({
        docGuid: document.id,
        principal: principal(1),
        filename: "test.txt",
        bytes: Buffer.from("data"),
      }),
    ).rejects.toMatchObject({ code: "DOCUMENT_OWNER_REQUIRED" });
    const proposal = await createTrustedChangeProposal({
      documentId: document.id,
      baseRevision: 1,
      contentMyst: source + "\nProposal\n",
      principal: principal(2),
    });
    expect(
      (
        await request(1, {
          method: "POST",
          url: `/api/v1/documents/${document.id}/proposals/${proposal.id}/review`,
        })
      ).statusCode,
    ).toBe(403);
    await expect(
      acceptProtocolProposal(principal(1), document.id, proposal.id),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const unknown = await request(0, {
      method: "POST",
      url: `/api/v1/documents/${document.id}/owners`,
      payload: { identifier: "missing@ownership.test" },
    });
    expect(unknown.statusCode).toBe(409);
    expect(unknown.json().code).toBe("DOCUMENT_INVITE_REQUIRED");
    await prisma.user.update({
      where: { id: ids[3] },
      data: { disabledAt: new Date() },
    });
    expect((await share(document.id, 0, 3)).statusCode).toBe(404);
    await prisma.user.update({
      where: { id: ids[3] },
      data: { disabledAt: null },
    });
  });

  it.each(["individual", "nested group"] as const)(
    "gives %s coowners publishing, saved edits, restore, type changes, proposals, comments, uploads and personal collections",
    async (kind) => {
      const document = await createDocument();
      const groupOwner =
        kind === "nested group" ? await shareWithGroup(document.id) : null;
      if (!groupOwner) await coown(document.id);
      else {
        const details = await request(1, {
          method: "GET",
          url: `/api/v1/documents/${document.id}`,
        });
        expect(details.json()).toMatchObject({
          canEditDirectly: true,
          owners: [
            { userId: ids[0], displayName: "Owner 0" },
            {
              groupId: groupOwner.group.id,
              displayName: groupOwner.group.name,
            },
          ],
        });
        expect(
          (
            await request(3, {
              method: "GET",
              url: `/api/v1/documents/${document.id}`,
            })
          ).json().canEditDirectly,
        ).toBe(true);
        expect(
          await prisma.documentOwner.count({
            where: { documentId: document.id, userId: ids[1] },
          }),
        ).toBe(0);
      }
      const myDocuments = (
        await request(1, { method: "GET", url: "/api/v1/documents?scope=mine" })
      ).json();
      expect(
        myDocuments.items.some(
          (item: { id: string }) => item.id === document.id,
        ),
      ).toBe(true);
      const library = (
        await request(1, {
          method: "GET",
          url: "/api/v1/home/publications?scope=mine",
        })
      ).json();
      expect(library.items).toContainEqual(
        expect.objectContaining({
          id: document.id,
          owner: `Owner 0, ${groupOwner?.group.name ?? "Owner 1"}`,
          ownerNames: ["Owner 0", groupOwner?.group.name ?? "Owner 1"],
        }),
      );
      const saved = await request(1, {
        method: "PUT",
        url: `/api/v1/documents/${document.id}/saved-edits`,
        payload: {
          baseRevision: 1,
          rowVersion: 0,
          contentMyst: source + "\nSaved\n",
        },
      });
      expect(saved.statusCode, saved.body).toBe(200);
      const published = await request(1, {
        method: "PATCH",
        url: `/api/v1/documents/${document.id}`,
        payload: {
          baseRevision: 1,
          contentMyst: source + "\nPublished\n",
          documentType: "definition",
        },
      });
      expect(published.statusCode, published.body).toBe(200);
      expect(published.json()).toMatchObject({
        canEditDirectly: true,
        currentVersion: 2,
        documentType: "definition",
      });
      const restored = await request(1, {
        method: "POST",
        url: `/api/v1/documents/${document.id}/restore`,
        payload: { baseRevision: 2, revision: 1 },
      });
      expect(restored.statusCode, restored.body).toBe(200);
      const proposal = await createTrustedChangeProposal({
        documentId: document.id,
        baseRevision: 3,
        contentMyst: source + "\nProposal\n",
        principal: principal(2),
      });
      const review = await request(1, {
        method: "POST",
        url: `/api/v1/documents/${document.id}/proposals/${proposal.id}/review`,
      });
      expect(review.statusCode, review.body).toBe(200);
      const reviewData = review.json();
      const savedReview = await request(1, {
        method: "PATCH",
        url: `/api/v1/documents/${document.id}/proposals/${proposal.id}/review`,
        payload: {
          reviewBaseRevision: reviewData.reviewBaseRevision,
          contentMyst: source + "\nProposal\n",
          dispositions: Object.fromEntries(
            reviewData.hunks.map((hunk: { id: string }) => [
              hunk.id,
              "accepted",
            ]),
          ),
          collisionResolutions: {},
          rowVersion: reviewData.draftRowVersion,
        },
      });
      expect(savedReview.statusCode, savedReview.body).toBe(200);
      const publishedReview = await request(1, {
        method: "POST",
        url: `/api/v1/documents/${document.id}/proposals/${proposal.id}/publish`,
        payload: {
          proposalRowVersion: reviewData.proposalRowVersion,
          draftRowVersion: savedReview.json().rowVersion,
        },
      });
      expect(publishedReview.statusCode, publishedReview.body).toBe(200);
      const edit = await createProposalEdit(principal(2), {
        operation: "update",
        docGuid: document.id,
      });
      await stageEditDocument(
        edit.editGuid,
        principal(2),
        Buffer.from(source + "\nProtocol proposal\n"),
      );
      const committed = (await commitProposalEdit(
        edit.editGuid,
        principal(2),
      )) as { proposal: { proposalId: string } };
      const accepted = await acceptProtocolProposal(
        principal(1),
        document.id,
        committed.proposal.proposalId,
      );
      expect(accepted.status).toBe("accepted");
      expect(
        (
          await acceptProtocolProposal(
            principal(0),
            document.id,
            committed.proposal.proposalId,
          )
        ).status,
      ).toBe("accepted");
      const comment = await request(2, {
        method: "POST",
        url: `/api/v1/documents/${document.id}/comments`,
        payload: { body: "Feedback", baseRevision: accepted.document.version },
      });
      expect(comment.statusCode, comment.body).toBe(201);
      const discussions = (
        await request(1, { method: "GET", url: "/api/v1/home/discussions" })
      ).json();
      expect(discussions.items).toContainEqual(
        expect.objectContaining({
          documentId: document.id,
          relationship: "On your document",
        }),
      );
      const pending = (
        await request(1, { method: "GET", url: "/api/v1/comments/pending" })
      ).json();
      expect(pending.items).toContainEqual(
        expect.objectContaining({ id: comment.json().id, canClose: true }),
      );
      const closed = await request(1, {
        method: "POST",
        url: `/api/v1/documents/${document.id}/comments/${comment.json().id}/close`,
        payload: { rowVersion: comment.json().rowVersion },
      });
      expect(closed.statusCode, closed.body).toBe(200);
      const asset = await stageDocumentAsset({
        docGuid: document.id,
        principal: principal(1),
        filename: "test.txt",
        bytes: Buffer.from("data"),
      });
      const stored = await prisma.asset.findFirstOrThrow({
        where: { canonicalName: asset.name },
      });
      assetIds.push(stored.id);
      expect(stored.createdBy).toBe(ids[1]);
      if (groupOwner) {
        await updateUserGroup({ id: groupOwner.nested.id }, { userIds: [] });
        const revoked = await request(1, {
          method: "GET",
          url: `/api/v1/documents/${document.id}`,
        });
        expect(revoked.json().canEditDirectly).toBe(false);
        const refused = await request(1, {
          method: "PATCH",
          url: `/api/v1/documents/${document.id}`,
          payload: {
            baseRevision: accepted.document.version,
            contentMyst: source + "\nUnauthorized change\n",
          },
        });
        expect(refused.statusCode, refused.body).toBe(403);
        await updateUserGroup(
          { id: groupOwner.nested.id },
          { userIds: [ids[1]!] },
        );
      }
      const deleted = await request(1, {
        method: "DELETE",
        url: `/api/v1/documents/${document.id}`,
      });
      expect(deleted.statusCode, deleted.body).toBe(204);
    },
  );

  it("keeps a contributor’s saved edits usable after gaining ownership", async () => {
    const document = await createDocument();
    const edit = await createProposalEdit(principal(1), {
      operation: "update",
      docGuid: document.id,
    });
    const previous = await request(1, {
      method: "PUT",
      url: `/api/v1/documents/${document.id}/saved-edits`,
      payload: {
        baseRevision: 1,
        rowVersion: 0,
        proposalEditId: edit.editGuid,
        contentMyst: source + "\nContributor copy\n",
      },
    });
    expect(previous.statusCode, previous.body).toBe(200);
    await coown(document.id);
    const saved = await request(1, {
      method: "PUT",
      url: `/api/v1/documents/${document.id}/saved-edits`,
      payload: {
        baseRevision: 1,
        savedEditId: previous.json().id,
        rowVersion: previous.json().rowVersion,
        contentMyst: source + "\nOwner copy\n",
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().proposalEditId).toBe(edit.editGuid);
    const published = await request(1, {
      method: "PATCH",
      url: `/api/v1/documents/${document.id}`,
      payload: {
        baseRevision: 1,
        contentMyst: saved.json().contentMyst,
        savedEdit: { id: saved.json().id, rowVersion: saved.json().rowVersion },
      },
    });
    expect(published.statusCode, published.body).toBe(200);
    expect(
      (
        await request(1, {
          method: "GET",
          url: `/api/v1/documents/${document.id}/saved-edits`,
        })
      ).json().savedEdits,
    ).toBeNull();
  });

  it.each(["individual", "nested group"] as const)(
    "recognizes %s coowners in MCP draft authorization and publication decisions while keeping drafts private",
    async (kind) => {
      const grant = kind === "nested group" ? shareWithGroup : coown;
      const document = await createDocument();
      const beforeOwnership = await createDraft(principal(1), {
        instructions: "Existing contributor draft",
        targets: [{ operation: "update", docGuid: document.id }],
      });
      drafts.push(beforeOwnership.draftGuid);
      const contributorDraft = await prisma.draft.findUniqueOrThrow({
        where: { id: beforeOwnership.draftGuid },
        include: { targets: true },
      });
      expect(
        (await draftAcceptActions(contributorDraft)).get(document.id),
      ).toBe("propose");
      await grant(document.id);
      expect(
        (await draftAcceptActions(contributorDraft)).get(document.id),
      ).toBe("publish");
      expect(contributorDraft.targets[0]?.commentPolicy).toBe("proposal_local");
      const resumed = await createDraft(
        { ...principal(1), channel: "mcp" },
        {
          instructions: "Resume as coowner",
          targets: [{ operation: "update", docGuid: document.id }],
        },
      );
      expect(resumed.draftGuid).toBe(contributorDraft.id);
      expect(
        await prisma.draftDocumentTarget.findFirst({
          where: { draftId: resumed.draftGuid, docGuid: document.id },
          select: { commentPolicy: true },
        }),
      ).toEqual({ commentPolicy: "proposal_local" });

      const secondDocument = await createDocument();
      await grant(secondDocument.id);
      const draft = await createDraft(
        { ...principal(1), channel: "mcp" },
        {
          instructions: "Start a draft as coowner",
          targets: [{ operation: "update", docGuid: secondDocument.id }],
        },
      );
      drafts.push(draft.draftGuid);
      const stored = await prisma.draft.findUniqueOrThrow({
        where: { id: draft.draftGuid },
        include: { targets: true },
      });
      expect((await draftAcceptActions(stored)).get(secondDocument.id)).toBe(
        "publish",
      );
      expect(stored.targets[0]?.commentPolicy).toBe("owner_merge");
      await expect(
        createDraft(
          { ...principal(2), channel: "mcp" },
          {
            instructions: "Unauthorized edit",
            targets: [{ operation: "update", docGuid: document.id }],
          },
        ),
      ).rejects.toMatchObject({ code: "DOCUMENT_OWNER_REQUIRED" });
      const privateDrafts = (
        await request(0, {
          method: "GET",
          url: `/api/v1/documents/${document.id}/drafts`,
        })
      ).json();
      expect(privateDrafts.items).toEqual([]);
    },
  );

  it("does not infer ownership from a changed creator or grant access to deleted documents", async () => {
    const document = await createDocument();
    await prisma.document.update({
      where: { id: document.id },
      data: { createdBy: ids[2] },
    });
    expect(
      (
        await request(2, {
          method: "GET",
          url: `/api/v1/documents/${document.id}`,
        })
      ).json().canEditDirectly,
    ).toBe(false);
    expect(
      (
        await request(0, {
          method: "GET",
          url: `/api/v1/documents/${document.id}`,
        })
      ).json().canEditDirectly,
    ).toBe(true);
    expect(
      (
        await request(0, {
          method: "DELETE",
          url: `/api/v1/documents/${document.id}`,
        })
      ).statusCode,
    ).toBe(204);
    expect((await share(document.id)).statusCode).toBe(404);
  });
});
