import { randomUUID } from "node:crypto";
import dotenv from "dotenv";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { prisma, Prisma, documentGuid } from "@nucb/database";
import { buildApp } from "../src/app.js";
import { createSession } from "../src/auth/session.js";
import type { Principal } from "../src/auth/principal.js";
import {
  createDraft,
  draftOpen,
  draftCommentEvents,
  acceptDraft,
} from "../src/modules/protocol/service.js";
import {
  issueWorkspaceLink,
  workspacePrincipal,
} from "../src/modules/workspace/access.js";
import {
  contentHash,
  documentPatchCodec,
} from "../src/modules/documents/history.js";
import {
  MemoryAssetStore,
  setAssetStoreForTests,
} from "../src/modules/assets/store.js";

dotenv.config({ path: "../../.env", quiet: true });

describe.runIf(process.env.RUN_INTEGRATION === "1")(
  "PRD-019 draft workspace",
  () => {
    const app = buildApp();
    const ids = [randomUUID(), randomUUID()];
    const drafts: string[] = [],
      docs: string[] = [];
    const p: Principal = {
      userId: ids[0]!,
      displayName: "Workspace editor",
      channel: "web",
      scopes: new Set(),
    };
    const grantId = randomUUID(),
      clientId = randomUUID();
    const mcp: Principal = {
      ...p,
      channel: "mcp",
      clientGrantId: grantId,
      scopes: new Set(["drafts:read", "proposals:create"]),
    };
    let accountCookie = "";
    const host = "localhost:5184",
      origin = `http://${host}`;
    const root = (id: string) => `/api/v1/workspace/${id}`;
    async function draft(
      targets: Parameters<typeof createDraft>[1]["targets"] = [
        { operation: "create", documentType: "definition" },
      ],
    ) {
      const created = await createDraft(p, {
        instructions: "Collaborate",
        targets,
      });
      drafts.push(created.draftGuid);
      const row = await prisma.draft.findUniqueOrThrow({
        where: { id: created.draftGuid },
        include: { targets: true },
      });
      return { id: row.id, doc: row.targets[0]!.docGuid };
    }
    async function session(id: string, principal = p) {
      const link = await issueWorkspaceLink(principal, id);
      const response = await app.inject({
        method: "POST",
        url: `${root(id)}/session`,
        headers: { host, origin },
        payload: {
          key: new URLSearchParams(
            new URL(link.workspaceUrl).hash.slice(1),
          ).get("key"),
        },
      });
      expect(response.statusCode, response.body).toBe(200);
      const cookie = String(response.headers["set-cookie"]).split(";")[0]!;
      return { cookie, link, headers: { host, origin, cookie } };
    }
    async function save(
      d: { id: string; doc: string },
      cookie: string,
      revision = 0,
      source = "# Workspace\n\nShared draft.\n",
    ) {
      return app.inject({
        method: "PUT",
        url: `${root(d.id)}/documents/${d.doc}`,
        headers: { host, origin, cookie },
        payload: { revision, contentMyst: source },
      });
    }
    async function prepare(id: string, cookie: string) {
      const response = await app.inject({
        method: "POST",
        url: `${root(id)}/prepare`,
        headers: { host, origin, cookie },
      });
      expect(response.statusCode, response.body).toBe(200);
      return response.json();
    }
    beforeAll(async () => {
      setAssetStoreForTests(new MemoryAssetStore());
      for (const id of ids)
        await prisma.user.create({
          data: {
            id,
            displayName: id === ids[0] ? p.displayName : "Other author",
            email: `${id}@test.example`,
            passwordHash: "test",
            emailVerifiedAt: new Date(),
          },
        });
      accountCookie = `nucb_session=${(await createSession(ids[0]!)).rawToken}`;
      await prisma.mcpOAuthClient.create({
        data: { id: clientId, name: "Workspace test", redirectUris: [] },
      });
      await prisma.mcpClientGrant.create({
        data: {
          id: grantId,
          clientId,
          clientName: "Workspace test",
          userId: ids[0]!,
          scopes: ["drafts:read", "proposals:create"],
          resource: "http://localhost:3000/mcp",
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });
    });
    afterAll(async () => {
      await app.close();
      await prisma.draft.deleteMany({ where: { id: { in: drafts } } });
      await prisma.document.deleteMany({
        where: { OR: [{ id: { in: docs } }, { createdBy: { in: ids } }] },
      });
      await prisma.asset.deleteMany({ where: { createdBy: { in: ids } } });
      await prisma.mcpClientGrant.deleteMany({ where: { id: grantId } });
      await prisma.mcpOAuthClient.deleteMany({ where: { id: clientId } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
      await prisma.$disconnect();
    });

    it("edits before submission, comments with provenance, prepares without publication, and shares state with MCP", async () => {
      const d = await draft();
      const s = await session(d.id);
      const initial = await app.inject({
        url: `${root(d.id)}/preview`,
        headers: s.headers,
      });
      expect(initial.statusCode, initial.body).toBe(200);
      expect(initial.json().documents[0]).toMatchObject({
        revision: 0,
        contentMyst: "",
      });
      expect(initial.json()).not.toHaveProperty("bearer");
      expect(initial.json()).not.toHaveProperty("permittedContext");
      expect((await save(d, s.cookie)).statusCode).toBe(200);
      expect((await save(d, s.cookie, 0)).statusCode).toBe(412);
      const comment = await app.inject({
        method: "POST",
        url: `${root(d.id)}/documents/${d.doc}/comments`,
        headers: s.headers,
        payload: { body: "Please revise this", baseRevision: 1 },
      });
      expect(comment.statusCode, comment.body).toBe(201);
      expect(comment.json()).toMatchObject({
        viaDraftLink: true,
        author: { id: ids[0], displayName: "Workspace editor via draft link" },
      });
      const row = await prisma.draftDocumentRevision.findFirstOrThrow({
        where: { draftId: d.id },
      });
      expect(row.editorProvenance).toMatchObject({
        channel: "draft-workspace",
        grantId: s.link.grantId,
      });
      const submitted = await prepare(d.id, s.cookie);
      expect(submitted.workspaceRevision).toBeGreaterThan(0);
      expect(await prisma.document.count({ where: { id: d.doc } })).toBe(0);
      expect(
        await prisma.documentChangeProposal.count({ where: { draftId: d.id } }),
      ).toBe(0);
      const opened = await draftOpen(mcp, d.id);
      expect(opened).toHaveProperty("workspaceUrl");
      expect(opened).toHaveProperty("reviewUrl");
      if (!("bearer" in opened)) throw new Error("Expected open draft");
      expect(
        (await draftCommentEvents(d.id, opened.bearer, d.doc)).comments[0]
          ?.viaDraftLink,
      ).toBe(true);
      expect(
        (await app.inject({ url: `${root(d.id)}/preview`, headers: s.headers }))
          .statusCode,
      ).toBe(200);
    });

    it("rejects privileged operations, forged authorship, missing preconditions, and foreign origins", async () => {
      const d = await draft(),
        s = await session(d.id);
      for (const suffix of ["accept", "discard", "workspace-links"]) {
        const result = await app.inject({
          method: "POST",
          url:
            suffix === "workspace-links"
              ? `/api/v1/editorial-drafts/${d.id}/${suffix}`
              : `/api/v1/editorial-drafts/${d.id}/preview/${suffix}`,
          headers: { ...s.headers, cookie: `${s.cookie}; ${accountCookie}` },
          payload: { workspaceRevision: 0 },
        });
        expect(result.statusCode).toBe(403);
      }
      expect(
        (
          await app.inject({
            method: "PUT",
            url: `${root(d.id)}/documents/${d.doc}`,
            headers: s.headers,
            payload: { contentMyst: "# Missing revision" },
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await app.inject({
            method: "PUT",
            url: `${root(d.id)}/documents/${d.doc}`,
            headers: { ...s.headers, origin: "https://attacker.example" },
            payload: { contentMyst: "# Wrong origin", revision: 0 },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: "POST",
            url: `${root(d.id)}/session`,
            headers: { host },
            payload: { key: "x".repeat(43) },
          })
        ).statusCode,
      ).toBe(403);
      await save(d, s.cookie);
      expect(
        (
          await app.inject({
            method: "POST",
            url: `${root(d.id)}/documents/${d.doc}/comments`,
            headers: s.headers,
            payload: { body: "Forged", baseRevision: 1, createdBy: ids[1] },
          })
        ).statusCode,
      ).toBe(400);
      const principal = await workspacePrincipal(d.id, s.cookie);
      await expect(
        acceptDraft(principal, { draftGuid: d.id, workspaceRevision: 1 }),
      ).rejects.toMatchObject({ code: "DRAFT_NOT_FOUND" });
    });

    it("isolates drafts, sessions, and unrelated private assets", async () => {
      const a = await draft(),
        b = await draft(),
        s = await session(a.id);
      expect(
        (await app.inject({ url: `${root(b.id)}/preview`, headers: s.headers }))
          .statusCode,
      ).toBe(403);
      expect((await save({ id: a.id, doc: b.doc }, s.cookie)).statusCode).toBe(
        404,
      );
      expect(
        (
          await app.inject({
            url: `${root(a.id)}/assets/asset_ABC_missing.png`,
            headers: s.headers,
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await app.inject({
            url: `${root(a.id)}/preview`,
            headers: { host, cookie: accountCookie },
          })
        ).statusCode,
      ).toBe(401);
    });

    it("revokes one link's sessions, retains independent links, and restores expired sessions through the durable URL", async () => {
      const d = await draft(),
        a = await session(d.id),
        b = await session(d.id);
      await prisma.draftWorkspaceSession.updateMany({
        where: { grantId: a.link.grantId },
        data: { expiresAt: new Date(0) },
      });
      expect(
        (await app.inject({ url: `${root(d.id)}/preview`, headers: a.headers }))
          .statusCode,
      ).toBe(401);
      const reopened = await app.inject({
        method: "POST",
        url: `${root(d.id)}/session`,
        headers: { host, origin },
        payload: {
          key: new URLSearchParams(
            new URL(a.link.workspaceUrl).hash.slice(1),
          ).get("key"),
        },
      });
      expect(reopened.statusCode).toBe(200);
      const renewedCookie = String(reopened.headers["set-cookie"]).split(
        ";",
      )[0]!;
      const revoke = await app.inject({
        method: "POST",
        url: `/api/v1/editorial-drafts/${d.id}/workspace-links/${a.link.grantId}/revoke`,
        headers: { cookie: accountCookie },
      });
      expect(revoke.statusCode).toBe(200);
      expect(
        (
          await app.inject({
            url: `${root(d.id)}/preview`,
            headers: { host, cookie: renewedCookie },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (await app.inject({ url: `${root(d.id)}/preview`, headers: b.headers }))
          .statusCode,
      ).toBe(200);
      const all = await app.inject({
        method: "POST",
        url: `/api/v1/editorial-drafts/${d.id}/workspace-links/all/revoke`,
        headers: { cookie: accountCookie },
      });
      expect(all.statusCode).toBe(200);
      expect(
        (await app.inject({ url: `${root(d.id)}/preview`, headers: b.headers }))
          .statusCode,
      ).toBe(403);
    });

    it("keeps durable links independent of OAuth token expiry but honors parent revocation", async () => {
      const d = await draft(),
        s = await session(d.id, mcp);
      await prisma.mcpClientGrant.update({
        where: { id: grantId },
        data: { expiresAt: new Date(0) },
      });
      expect(
        (await app.inject({ url: `${root(d.id)}/preview`, headers: s.headers }))
          .statusCode,
      ).toBe(200);
      await prisma.mcpClientGrant.update({
        where: { id: grantId },
        data: { revokedAt: new Date() },
      });
      expect(
        (await app.inject({ url: `${root(d.id)}/preview`, headers: s.headers }))
          .statusCode,
      ).toBe(403);
      await prisma.mcpClientGrant.update({
        where: { id: grantId },
        data: { revokedAt: null, expiresAt: new Date(Date.now() + 3600_000) },
      });
    });

    it("preserves update bases and inherited authorship, and cannot modify another author's wording", async () => {
      const id = documentGuid(),
        source = "# Existing\n\nOriginal words.\n";
      docs.push(id);
      await prisma.document.create({
        data: {
          isPublic: true,
          id,
          slug: id,
          title: "Existing",
          documentType: "definition",
          contentMyst: source,
          contentSha256: contentHash(source),
          createdBy: ids[0]!,
          revisions: {
            create: {
              revisionNumber: 1,
              patch: documentPatchCodec.createPatch("", source) as never,
              parentContentSha256: contentHash(""),
              contentSha256: contentHash(source),
              editBaseRevisionNumber: 1,
              createdBy: ids[0]!,
            },
          },
        },
      });
      await prisma.documentComment.create({
        data: {
          documentId: id,
          body: "Inherited",
          createdBy: ids[1]!,
          originalAnchor: Prisma.JsonNull,
          currentAnchor: Prisma.JsonNull,
          lastReconciledRevision: 1,
          anchorHealth: "unanchored",
        },
      });
      const d = await draft([{ operation: "update", docGuid: id }]),
        s = await session(d.id);
      const initial = (
        await app.inject({ url: `${root(d.id)}/preview`, headers: s.headers })
      ).json();
      expect(initial.documents[0].contentMyst).toBe(source);
      const comment = initial.documents[0].comments[0];
      expect(comment.author.id).toBe(ids[1]);
      expect(
        (
          await app.inject({
            method: "PATCH",
            url: `${root(d.id)}/documents/${id}/comments/${comment.id}`,
            headers: s.headers,
            payload: { body: "Impersonation", rowVersion: comment.rowVersion },
          })
        ).statusCode,
      ).toBe(403);
      const closed = await app.inject({
        method: "POST",
        url: `${root(d.id)}/documents/${id}/comments/${comment.id}/close`,
        headers: s.headers,
        payload: { rowVersion: comment.rowVersion },
      });
      expect(closed.statusCode, closed.body).toBe(200);
      expect(
        (
          await prisma.documentComment.findFirstOrThrow({
            where: { documentId: id },
          })
        ).disposition,
      ).toBe("open");
    });

    it("rejects stale authenticated acceptance, publishes only the reviewed version, and retains comment attribution", async () => {
      const d = await draft(),
        s = await session(d.id);
      await save(d, s.cookie);
      const reviewed = await prepare(d.id, s.cookie);
      await save(d, s.cookie, 1, "# Workspace\n\nNewer words.\n");
      const stale = await app.inject({
        method: "POST",
        url: `/api/v1/editorial-drafts/${d.id}/preview/accept`,
        headers: { cookie: accountCookie },
        payload: { workspaceRevision: reviewed.workspaceRevision },
      });
      expect(stale.statusCode).toBe(409);
      const comment = await app.inject({
        method: "POST",
        url: `${root(d.id)}/documents/${d.doc}/comments`,
        headers: s.headers,
        payload: { body: "Link feedback", baseRevision: 2 },
      });
      expect(comment.statusCode).toBe(201);
      const prepared = await prepare(d.id, s.cookie);
      const accepted = await app.inject({
        method: "POST",
        url: `/api/v1/editorial-drafts/${d.id}/preview/accept`,
        headers: { cookie: accountCookie },
        payload: { workspaceRevision: prepared.workspaceRevision },
      });
      expect(accepted.statusCode, accepted.body).toBe(200);
      expect(accepted.json().proposals[0].autoAccepted, accepted.body).toBe(
        true,
      );
      expect(
        (
          await prisma.documentComment.findFirstOrThrow({
            where: { documentId: d.doc },
          })
        ).viaDraftLink,
      ).toBe(true);
      expect(
        (await app.inject({ url: `${root(d.id)}/preview`, headers: s.headers }))
          .statusCode,
      ).toBe(403);
      expect((await save(d, s.cookie, 2)).statusCode).toBe(403);
    });

    it("keeps independent link cookies usable together and serializes concurrent saves", async () => {
      const d = await draft(),
        a = await session(d.id),
        b = await session(d.id);
      const cookie = `${a.cookie}; ${b.cookie}`;
      for (const link of [a, b])
        expect(
          (
            await app.inject({
              url: `${root(d.id)}/preview?grant=${link.link.grantId}`,
              headers: { host, cookie },
            })
          ).statusCode,
        ).toBe(200);
      const writes = await Promise.all([
        save(d, a.cookie, 0, "# First\n"),
        save(d, b.cookie, 0, "# Second\n"),
      ]);
      expect(writes.map((r) => r.statusCode).sort()).toEqual([200, 412]);
      expect(
        await prisma.draftDocumentRevision.count({ where: { draftId: d.id } }),
      ).toBe(1);
      await app.inject({
        method: "POST",
        url: `/api/v1/editorial-drafts/${d.id}/workspace-links/${b.link.grantId}/revoke`,
        headers: { cookie: accountCookie },
      });
      expect(
        (
          await app.inject({
            url: `${root(d.id)}/preview?grant=${a.link.grantId}`,
            headers: { host, cookie },
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await app.inject({
            url: `${root(d.id)}/preview?grant=${b.link.grantId}`,
            headers: { host, cookie },
          })
        ).statusCode,
      ).toBe(403);
    });

    it("ends access for discard, explicit draft expiry, reassignment, and disabled accounts", async () => {
      for (const change of [
        { status: "cancelled" },
        { expiresAt: new Date(0) },
        { assignedTo: ids[1]! },
      ]) {
        const d = await draft(),
          s = await session(d.id);
        await prisma.draft.update({ where: { id: d.id }, data: change });
        expect(
          (
            await app.inject({
              url: `${root(d.id)}/preview`,
              headers: s.headers,
            })
          ).statusCode,
        ).toBe(403);
        expect((await save(d, s.cookie)).statusCode).toBe(403);
      }
      const d = await draft(),
        s = await session(d.id);
      await prisma.user.update({
        where: { id: ids[0] },
        data: { disabledAt: new Date() },
      });
      try {
        expect(
          (
            await app.inject({
              url: `${root(d.id)}/preview`,
              headers: s.headers,
            })
          ).statusCode,
        ).toBe(403);
      } finally {
        await prisma.user.update({
          where: { id: ids[0] },
          data: { disabledAt: null },
        });
      }
      expect(
        (await app.inject({ url: `${root(d.id)}/preview`, headers: s.headers }))
          .statusCode,
      ).toBe(403);
    });

    it("edits all declared targets but sends other owners' proposals only through authenticated review", async () => {
      const id = documentGuid(),
        source = "# Other owner\n\nPublished text.\n";
      docs.push(id);
      await prisma.document.create({
        data: {
          isPublic: true,
          id,
          slug: id,
          title: "Other owner",
          documentType: "definition",
          contentMyst: source,
          contentSha256: contentHash(source),
          createdBy: ids[1]!,
          revisions: {
            create: {
              revisionNumber: 1,
              patch: documentPatchCodec.createPatch("", source) as never,
              parentContentSha256: contentHash(""),
              contentSha256: contentHash(source),
              editBaseRevisionNumber: 1,
              createdBy: ids[1]!,
            },
          },
        },
      });
      const d = await draft([
          { operation: "update", docGuid: id },
          { operation: "create", documentType: "definition" },
        ]),
        s = await session(d.id);
      const targets = await prisma.draftDocumentTarget.findMany({
        where: { draftId: d.id },
      });
      for (const target of targets)
        expect(
          (
            await save(
              { id: d.id, doc: target.docGuid },
              s.cookie,
              0,
              target.operation === "update"
                ? source + "\nProposed addition.\n"
                : "# New draft target\n",
            )
          ).statusCode,
        ).toBe(200);
      const prepared = await prepare(d.id, s.cookie);
      expect(
        await prisma.documentChangeProposal.count({ where: { draftId: d.id } }),
      ).toBe(0);
      const accepted = await app.inject({
        method: "POST",
        url: `/api/v1/editorial-drafts/${d.id}/preview/accept`,
        headers: { cookie: accountCookie },
        payload: { workspaceRevision: prepared.workspaceRevision },
      });
      expect(accepted.statusCode, accepted.body).toBe(200);
      expect(
        accepted
          .json()
          .proposals.find(
            (proposal: { docGuid: string }) => proposal.docGuid === id,
          ),
      ).toMatchObject({ autoAccepted: false, status: "open" });
      expect(
        (await prisma.document.findUniqueOrThrow({ where: { id } }))
          .contentMyst,
      ).toBe(source);
      expect(
        (await app.inject({ url: `${root(d.id)}/preview`, headers: s.headers }))
          .statusCode,
      ).toBe(403);
    });
  },
);
