import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma, assetGuid } from "@nucb/database";
import { buildApp } from "../src/app.js";
import { cleanupStagedAssets } from "../src/modules/assets/service.js";
import {
  MemoryAssetStore,
  setAssetStoreForTests,
} from "../src/modules/assets/store.js";

const integration = describe.runIf(process.env.RUN_INTEGRATION === "1");
integration("private saved manual edits", () => {
  const app = buildApp();
  const ownerId = randomUUID();
  const contributorId = randomUUID();
  const ownerToken = randomUUID();
  const contributorToken = randomUUID();
  const headers = { cookie: `nucb_session=${ownerToken}` };
  const contributorHeaders = { cookie: `nucb_session=${contributorToken}` };
  const documents: string[] = [];
  const assets: string[] = [];
  const base = "# Document\n\nFirst paragraph.\n\nLast paragraph.\n";
  const copy = base.replace("First paragraph.", "Private work.");
  beforeAll(async () => {
    setAssetStoreForTests(new MemoryAssetStore());
    for (const [id, token] of [
      [ownerId, ownerToken],
      [contributorId, contributorToken],
    ]) {
      await prisma.user.create({
        data: {
          id,
          displayName: id,
          email: `${id}@saved-edits.example`,
          emailVerifiedAt: new Date(),
          passwordHash: "integration-test-only",
        },
      });
      await prisma.webSession.create({
        data: {
          userId: id!,
          tokenHash: createHash("sha256").update(token!).digest("hex"),
          expiresAt: new Date(Date.now() + 600000),
        },
      });
    }
  });
  afterAll(async () => {
    await app.close();
    await prisma.assetReference.deleteMany({
      where: { documentId: { in: documents } },
    });
    await prisma.document.deleteMany({ where: { id: { in: documents } } });
    await prisma.asset.deleteMany({ where: { id: { in: assets } } });
    await prisma.proposalEdit.deleteMany({
      where: { docGuid: { in: documents } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [ownerId, contributorId] } },
    });
    await prisma.$disconnect();
  });
  async function document() {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      headers,
      payload: {
        slug: `saved-${randomUUID()}`,
        documentType: "component",
        contentMyst: base,
      },
    });
    expect(response.statusCode, response.body).toBe(201);
    const id = response.json().id as string;
    documents.push(id);
    await prisma.document.update({ where: { id }, data: { isPublic: true } });
    return id;
  }
  const save = (
    id: string,
    contentMyst: string,
    rowVersion = 0,
    extra = {},
    auth = headers,
  ) =>
    app.inject({
      method: "PUT",
      url: `/api/v1/documents/${id}/saved-edits`,
      headers: auth,
      payload: {
        baseRevision: 1,
        contentMyst,
        rowVersion,
        ...extra,
      },
    });
  const read = (id: string, auth = headers) =>
    app.inject({
      method: "GET",
      url: `/api/v1/documents/${id}/saved-edits`,
      headers: auth,
    });

  it("saves incomplete source privately without publishing, rejects stale writes, and publishes the owner's copy directly", async () => {
    const id = await document();
    const incomplete =
      "Unfinished source without a title\n\n```{include} missing.md\n```";
    const saved = await save(id, incomplete);
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toMatchObject({
      contentMyst: incomplete,
      baseRevision: 1,
      baseContentMyst: base,
      rowVersion: 1,
    });
    expect(saved.headers["cache-control"]).toBe("no-store");
    expect((await read(id)).json().savedEdits.contentMyst).toBe(incomplete);
    expect((await read(id, contributorHeaders)).json()).toEqual({
      savedEdits: null,
    });
    expect(
      await prisma.documentChangeProposal.count({ where: { documentId: id } }),
    ).toBe(0);
    expect(
      (await prisma.document.findUniqueOrThrow({ where: { id } }))
        .currentRevisionNumber,
    ).toBe(1);
    const list = await app.inject({
      method: "GET",
      url: "/api/v1/documents",
      headers,
    });
    expect(
      list.json().items.find((item: { id: string }) => item.id === id)
        .hasSavedEdits,
    ).toBe(true);
    const otherList = await app.inject({
      method: "GET",
      url: "/api/v1/documents",
      headers: contributorHeaders,
    });
    expect(
      otherList.json().items.find((item: { id: string }) => item.id === id)
        .hasSavedEdits,
    ).toBe(false);

    expect((await save(id, "stale", 0)).statusCode).toBe(409);
    const valid = await save(id, copy, 1, { savedEditId: saved.json().id });
    expect(valid.statusCode, valid.body).toBe(200);
    expect(valid.json().rowVersion).toBe(2);
    const stalePublish = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${id}`,
      headers,
      payload: {
        baseRevision: 1,
        contentMyst: copy,
        savedEdit: { id: saved.json().id, rowVersion: 1 },
      },
    });
    expect(stalePublish.statusCode, stalePublish.body).toBe(409);
    expect(
      (await prisma.document.findUniqueOrThrow({ where: { id } })).contentMyst,
    ).toBe(base);
    expect((await read(id)).json().savedEdits.contentMyst).toBe(copy);
    const published = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${id}`,
      headers,
      payload: {
        baseRevision: 1,
        contentMyst: copy,
        savedEdit: { id: saved.json().id, rowVersion: 2 },
      },
    });
    expect(published.statusCode, published.body).toBe(200);
    expect(published.json()).toMatchObject({
      contentMyst: copy,
      currentVersion: 2,
    });
    expect((await read(id)).json()).toEqual({ savedEdits: null });
    expect(
      await prisma.documentChangeProposal.count({ where: { documentId: id } }),
    ).toBe(0);
  });

  it("preserves the original base while the document advances and merges it when publishing", async () => {
    const id = await document();
    const saved = await save(id, copy);
    expect(saved.statusCode).toBe(200);
    const elsewhere = base.replace("Last paragraph.", "Changed elsewhere.");
    const newer = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${id}`,
      headers,
      payload: { baseRevision: 1, contentMyst: elsewhere },
    });
    expect(newer.statusCode, newer.body).toBe(200);
    expect((await read(id)).json().savedEdits).toMatchObject({
      baseRevision: 1,
      baseContentMyst: base,
      contentMyst: copy,
    });
    const merged = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${id}`,
      headers,
      payload: {
        baseRevision: 1,
        contentMyst: copy,
        savedEdit: { id: saved.json().id, rowVersion: 1 },
      },
    });
    expect(merged.statusCode, merged.body).toBe(200);
    expect(merged.json().contentMyst).toBe(
      copy.replace("Last paragraph.", "Changed elsewhere."),
    );
    expect(merged.json().currentVersion).toBe(3);
  });

  it("retains saved uploads privately through cleanup and expiration, then proposes a contributor's changes", async () => {
    const id = await document();
    const staged = await app.inject({
      method: "POST",
      url: "/proposal-edits",
      headers: contributorHeaders,
      payload: { operation: "update", docGuid: id, baseRevision: 1 },
    });
    expect(staged.statusCode, staged.body).toBe(201);
    const editGuid = staged.json().editGuid as string;
    const assetId = assetGuid();
    assets.push(assetId);
    const name = `${assetId}_AEBAGBAFAYD2.png`;
    await prisma.asset.create({
      data: {
        id: assetId,
        status: "ready",
        originalFilename: "plot.png",
        safeFilename: name,
        canonicalName: name,
        createdBy: contributorId,
        createdVia: "web",
        mediaType: "image/png",
        proposalEditId: editGuid,
        createdAt: new Date(0),
      },
    });
    const withImage = `${copy}\n![Plot](./assets/${name})\n`;
    const saved = await save(
      id,
      withImage,
      0,
      { proposalEditId: editGuid },
      contributorHeaders,
    );
    expect(saved.statusCode, saved.body).toBe(200);
    expect((await read(id)).json()).toEqual({ savedEdits: null });
    expect(await prisma.assetReference.count({ where: { assetId } })).toBe(0);
    // An epoch cutoff keeps development uploads outside this cleanup run.
    await cleanupStagedAssets(new Date(1));
    expect(
      await prisma.asset.findUnique({ where: { id: assetId } }),
    ).not.toBeNull();
    await prisma.proposalEdit.update({
      where: { id: editGuid },
      data: { expiresAt: new Date(Date.now() - 1) },
    });
    const attempt = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${id}/saved-edits/propose`,
      headers: contributorHeaders,
      payload: {
        savedEditId: saved.json().id,
        rowVersion: 2,
        contentMyst: withImage,
      },
    });
    expect(attempt.statusCode, attempt.body).toBe(409);
    expect(
      (await read(id, contributorHeaders)).json().savedEdits.contentMyst,
    ).toBe(withImage);
    const invalid = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${id}/saved-edits/propose`,
      headers: contributorHeaders,
      payload: {
        savedEditId: saved.json().id,
        rowVersion: 1,
        contentMyst: "# Test\n\n```{include} missing.md\n```",
      },
    });
    expect(invalid.statusCode, invalid.body).toBe(400);
    expect(
      (await read(id, contributorHeaders)).json().savedEdits.contentMyst,
    ).toBe(withImage);
    const proposed = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${id}/saved-edits/propose`,
      headers: contributorHeaders,
      payload: {
        savedEditId: saved.json().id,
        rowVersion: 1,
        contentMyst: withImage,
      },
    });
    expect(proposed.statusCode, proposed.body).toBe(200);
    expect(
      await prisma.documentChangeProposal.count({
        where: { documentId: id, createdBy: contributorId },
      }),
    ).toBe(1);
    expect(
      (await prisma.document.findUniqueOrThrow({ where: { id } }))
        .currentRevisionNumber,
    ).toBe(1);
    expect((await read(id, contributorHeaders)).json()).toEqual({
      savedEdits: null,
    });
    expect(
      await prisma.assetReference.count({
        where: { assetId, referenceKind: "proposal" },
      }),
    ).toBe(1);
  });

  it("discards only the requesting user's current saved copy", async () => {
    const id = await document();
    const saved = await save(id, copy);
    expect(saved.statusCode).toBe(200);
    const url = `/api/v1/documents/${id}/saved-edits`;
    expect(
      (
        await app.inject({
          method: "DELETE",
          url,
          headers: contributorHeaders,
          payload: { savedEditId: saved.json().id, rowVersion: 1 },
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await app.inject({
          method: "DELETE",
          url,
          headers,
          payload: { savedEditId: saved.json().id, rowVersion: 2 },
        })
      ).statusCode,
    ).toBe(409);
    expect((await read(id)).json().savedEdits.contentMyst).toBe(copy);
    expect(
      (
        await app.inject({
          method: "DELETE",
          url,
          headers,
          payload: { savedEditId: saved.json().id, rowVersion: 1 },
        })
      ).statusCode,
    ).toBe(204);
    expect((await read(id)).json()).toEqual({ savedEdits: null });
    expect(
      (await prisma.document.findUniqueOrThrow({ where: { id } })).contentMyst,
    ).toBe(base);
    // A discarded copy's token cannot affect a new copy, even though both
    // copies start with rowVersion 1.
    const replacement = await save(id, copy);
    expect(replacement.statusCode, replacement.body).toBe(200);
    expect(replacement.json().rowVersion).toBe(1);
    const staleDelete = await app.inject({
      method: "DELETE",
      url,
      headers,
      payload: { savedEditId: saved.json().id, rowVersion: 1 },
    });
    expect(staleDelete.statusCode).toBe(409);
    const staleSave = await save(id, "Old tab", 1, {
      savedEditId: saved.json().id,
    });
    expect(staleSave.statusCode).toBe(409);
    const stalePublish = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${id}`,
      headers,
      payload: {
        baseRevision: 1,
        contentMyst: copy,
        savedEdit: { id: saved.json().id, rowVersion: 1 },
      },
    });
    expect(stalePublish.statusCode).toBe(409);
    expect((await read(id)).json().savedEdits.id).toBe(replacement.json().id);
  });
});
