import { readFile } from "node:fs/promises";
import { stageBrowserDraftAsset } from "../src/modules/protocol/service.js";
import { ingestAsset } from "../src/modules/assets/service.js";
import { reconstruct } from "../src/modules/documents/routes.js";
import {
  MemoryAssetStore,
  setAssetStoreForTests,
} from "../src/modules/assets/store.js";
import { randomUUID, createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma, documentGuid, assetGuid } from "@nucb/database";
import { buildApp } from "../src/app.js";
import {
  contentHash,
  documentPatchCodec,
} from "../src/modules/documents/history.js";
import { createTrustedChangeProposal } from "../src/modules/documents/proposals.js";
import {
  acceptDraft,
  acceptProtocolProposal,
  browserDraftPreview,
  createDraft,
  openBrowserDraft,
  stageDraftDocument,
  submitBrowserDraftChange,
} from "../src/modules/protocol/service.js";
import type { Principal } from "../src/auth/principal.js";

const integration = describe.runIf(process.env.RUN_INTEGRATION === "1");
integration("PRD-016 publication validation", () => {
  const userId = randomUUID(),
    otherId = randomUUID(),
    token = randomUUID();
  const docs: string[] = [],
    drafts: string[] = [],
    assets: string[] = [];
  const principal = (id = userId): Principal => ({
    userId: id,
    displayName: id,
    channel: "web",
    scopes: new Set(),
  });
  const app = buildApp();
  const headers = { cookie: `nucb_session=${token}` };
  beforeAll(async () => {
    setAssetStoreForTests(new MemoryAssetStore());
    for (const id of [userId, otherId])
      await prisma.user.create({
        data: {
          id,
          displayName: id,
          email: `${id}@test.example`,
          emailVerifiedAt: new Date(),
          passwordHash: "test",
        },
      });
    await prisma.webSession.create({
      data: {
        userId,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() + 600000),
      },
    });
  });
  afterAll(async () => {
    await app.close();
    await prisma.draft.deleteMany({ where: { id: { in: drafts } } });
    await prisma.assetReference.deleteMany({
      where: { documentId: { in: docs } },
    });
    await prisma.asset.deleteMany({ where: { id: { in: assets } } });
    await prisma.document.deleteMany({ where: { id: { in: docs } } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });
    setAssetStoreForTests();
    await prisma.$disconnect();
  });
  async function document(source = "# Test\n\nText.\n") {
    const id = documentGuid();
    docs.push(id);
    await prisma.document.create({
      data: {
        isPublic: true,
        id,
        slug: id,
        title: "Test",
        documentType: "guide",
        createdBy: userId,
        contentMyst: source,
        contentSha256: contentHash(source),
        revisions: {
          create: {
            revisionNumber: 1,
            patch: documentPatchCodec.createPatch("", source) as never,
            parentContentSha256: contentHash(""),
            contentSha256: contentHash(source),
            editBaseRevisionNumber: 1,
            createdBy: userId,
          },
        },
      },
    });
    return id;
  }
  async function draft(ids: string[], author = userId) {
    const opened = await createDraft(principal(author), {
      instructions: "Edit",
      targets: ids.map((docGuid) => ({
        operation: "update" as const,
        docGuid,
      })),
    });
    drafts.push(opened.draftGuid);
    await openBrowserDraft(opened.draftGuid, principal(author));
    return opened.draftGuid;
  }
  const stage = (
    draftGuid: string,
    docGuid: string,
    content: string,
    author = userId,
  ) =>
    stageDraftDocument({
      principal: principal(author),
      draftGuid,
      docGuid,
      bytes: Buffer.from(content),
      editorType: "user",
    });
  it("rejects direct publication with located diagnostics and retains the prior revision", async () => {
    const id = await document();
    for (const invalid of [
      "```{unknown}\nsource\n```",
      "$\\notACommand{x}$",
      "[broken](#missing)",
      "(same)=\n## One\n\n(same)=\n## Two",
    ]) {
      const response = await app.inject({
        method: "PATCH",
        url: `/api/v1/documents/${id}`,
        headers,
        payload: { baseRevision: 1, contentMyst: `# Test\n\n${invalid}` },
      });
      expect(response.statusCode, response.body).toBe(400);
      expect(response.json()).toMatchObject({
        code: "MYST_VALIDATION_FAILED",
        supportProfile: "biotic-myst-v1",
        diagnostics: expect.arrayContaining([
          expect.objectContaining({
            severity: "error",
            documentId: id,
            range: expect.any(Object),
          }),
        ]),
      });
    }
    expect(
      (await prisma.document.findUniqueOrThrow({ where: { id } }))
        .currentRevisionNumber,
    ).toBe(1);
  });
  it("preserves editable invalid drafts and returns every failing document at submission", async () => {
    const first = await document(),
      second = await document(),
      draftGuid = await draft([first, second]);
    await stage(draftGuid, first, "# Test\n\n{doc}`other.md`");
    await stage(draftGuid, second, "# Test\n\n[bad](#missing)");
    await expect(
      submitBrowserDraftChange(principal(), draftGuid),
    ).rejects.toMatchObject({
      code: "MYST_VALIDATION_FAILED",
      diagnostics: expect.arrayContaining([
        expect.objectContaining({ documentId: first, severity: "error" }),
        expect.objectContaining({ documentId: second, severity: "error" }),
      ]),
    });
    expect(
      await prisma.draftDocumentCandidate.count({
        where: { draftId: draftGuid },
      }),
    ).toBe(2);
    expect(
      (await prisma.draft.findUniqueOrThrow({ where: { id: draftGuid } }))
        .reviewStatus,
    ).not.toBe("awaiting_review");
  });
  it("does not allow proposal creation to bypass validation", async () => {
    const id = await document();
    await expect(
      createTrustedChangeProposal({
        principal: principal(otherId),
        documentId: id,
        baseRevision: 1,
        contentMyst: "# Test\n\n```{include} x.md\n```",
      }),
    ).rejects.toMatchObject({ code: "MYST_VALIDATION_FAILED" });
    expect(
      await prisma.documentChangeProposal.count({ where: { documentId: id } }),
    ).toBe(0);
  });
  it("validates canonical asset IDs and returns located missing-asset errors", async () => {
    const id = await document(),
      assetId = assetGuid(),
      name = `${assetId}_AEBAGBAFAYD2.png`;
    assets.push(assetId);
    await prisma.asset.create({
      data: {
        id: assetId,
        status: "ready",
        originalFilename: "plot.png",
        safeFilename: name,
        canonicalName: name,
        createdBy: userId,
        createdVia: "web",
        mediaType: "image/png",
      },
    });
    const source = `# Test\n\n![Plot][plot]\n\n[plot]: ./assets/${name}`;
    const saved = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${id}`,
      headers,
      payload: { baseRevision: 1, contentMyst: source },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(
      await prisma.assetReference.count({ where: { documentId: id, assetId } }),
    ).toBe(1);
    const missing = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${id}`,
      headers,
      payload: {
        baseRevision: 2,
        contentMyst: source.replace("AEBAGBAFAYD2", "BBBBBBBBBBBB"),
      },
    });
    expect(missing.statusCode, missing.body).toBe(404);
    expect(missing.json().diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "ASSET_NOT_FOUND",
          documentId: id,
          range: expect.any(Object),
        }),
      ]),
    );
  });
  it("keeps published content outside the new profile readable and unchanged", async () => {
    const source = '# Test\n\n<img src="https://example.com/x.png">';
    const id = await document(source);
    const read = await app.inject({
      method: "GET",
      url: `/api/v1/documents/${id}`,
      headers,
    });
    expect(read.statusCode, read.body).toBe(200);
    expect(read.json().contentMyst).toBe(source);
    expect(read.json().diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "MYST_HTML_UNSUPPORTED" }),
      ]),
    );
  });
  it("returns warnings without blocking readiness or publication", async () => {
    const id = await document(),
      draftGuid = await draft([id]);
    await stage(draftGuid, id, "# Test\n\n# Extra title\n\nChanged.");
    const submission = await submitBrowserDraftChange(principal(), draftGuid);
    expect(submission.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "MYST_ADDITIONAL_H1",
          severity: "warning",
        }),
      ]),
    );
    const preview = await browserDraftPreview(principal(), draftGuid);
    await acceptDraft(principal(), {
      draftGuid,
      workspaceRevision: preview.workspaceRevision,
    });
    expect(
      (await prisma.document.findUniqueOrThrow({ where: { id } }))
        .currentRevisionNumber,
    ).toBe(2);
  });
  it("revalidates a final merge that introduces an unresolved local reference", async () => {
    const base = "# Test\n\n## Target\n\nOriginal paragraph.\n";
    const id = await document(base),
      draftGuid = await draft([id], otherId);
    await stage(draftGuid, id, base + "\n[New reference](#target)\n", otherId);
    await submitBrowserDraftChange(principal(otherId), draftGuid);
    const preview = await browserDraftPreview(principal(otherId), draftGuid);
    const committed = await acceptDraft(principal(otherId), {
      draftGuid,
      workspaceRevision: preview.workspaceRevision,
    });
    const changed = base.replace("## Target", "## Renamed");
    const direct = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${id}`,
      headers,
      payload: { baseRevision: 1, contentMyst: changed },
    });
    expect(direct.statusCode, direct.body).toBe(200);
    await expect(
      acceptProtocolProposal(
        principal(),
        id,
        committed.proposals[0]!.proposalId,
      ),
    ).rejects.toMatchObject({
      code: "MYST_VALIDATION_FAILED",
      diagnostics: expect.arrayContaining([
        expect.objectContaining({ code: "MYST_REFERENCE_UNRESOLVED" }),
      ]),
    });
    expect(
      (await prisma.document.findUniqueOrThrow({ where: { id } })).contentMyst,
    ).toBe(changed);
  });
  it("publishes SeqViz only after checking FASTA content and asset access", async () => {
    const id = await document();
    const binding = (path: string) =>
      `# Test\n\n:::{viewer} seqviz@1\n:alt: Sequence\n\n${JSON.stringify({ inputs: { sequence: path } })}\n:::`;
    for (const [bytes, author, expected] of [
      ["invalid", userId, 400],
      [">one\nACTG", otherId, 404],
      [">one\nACTG", userId, 200],
    ] as const) {
      const asset = await ingestAsset({
        principal: principal(author),
        filename: "input.fasta",
        declaredMediaType: "application/octet-stream",
        bytes: Buffer.from(bytes),
      });
      assets.push(asset.id);
      const response = await app.inject({
        method: "PATCH",
        url: `/api/v1/documents/${id}`,
        headers,
        payload: { baseRevision: 1, contentMyst: binding(asset.sourcePath) },
      });
      expect(response.statusCode, response.body).toBe(expected);
      if (expected === 400)
        expect(response.json().diagnostics).toContainEqual(
          expect.objectContaining({
            code: "VIEWER_INPUT_INVALID",
            range: expect.any(Object),
          }),
        );
      if (expected === 200)
        expect(
          await prisma.assetReference.count({
            where: { documentId: id, assetId: asset.id },
          }),
        ).toBe(1);
    }
  });
  it("rewrites a staged viewer filename, reviews publication, and retains its original display settings in history", async () => {
    const id = await document();
    const draftGuid = await draft([id]);
    const asset = await stageBrowserDraftAsset({
      draftGuid,
      principal: principal(),
      filename: 'a "quoted" λ.fasta',
      bytes: Buffer.from(">one\nACTGACTG"),
    });
    const storedAsset = await prisma.asset.findUniqueOrThrow({
      where: { canonicalName: asset.name },
    });
    assets.push(storedAsset.id);
    const content = `# Test\n\n:::{viewer} seqviz@1\n:alt: Construct sequence.\n\n${JSON.stringify({ inputs: { sequence: asset.originalFilename }, options: { layout: "linear" } })}\n:::`;
    await stage(draftGuid, id, content);
    await submitBrowserDraftChange(principal(), draftGuid);
    const candidate = await prisma.draftDocumentCandidate.findFirstOrThrow({
      where: { draftId: draftGuid },
    });
    expect(candidate.contentMyst).toContain(asset.sourcePath);
    expect(candidate.contentMyst).not.toContain(asset.originalFilename);
    const preview = await browserDraftPreview(principal(), draftGuid);
    await acceptDraft(principal(), {
      draftGuid,
      workspaceRevision: preview.workspaceRevision,
    });
    const published = await prisma.document.findUniqueOrThrow({
      where: { id },
    });
    const changed = published.contentMyst.replace('"linear"', '"circular"');
    const migration = await draft([id]);
    await stage(migration, id, changed);
    await submitBrowserDraftChange(principal(), migration);
    const migrationPreview = await browserDraftPreview(principal(), migration);
    await acceptDraft(principal(), {
      draftGuid: migration,
      workspaceRevision: migrationPreview.workspaceRevision,
    });
    expect((await reconstruct(id, 2)).contentMyst).toContain('"linear"');
    expect((await reconstruct(id, 3)).contentMyst).toContain('"circular"');
    expect(
      await prisma.assetReference.count({
        where: { documentId: id, assetId: storedAsset.id },
      }),
    ).toBeGreaterThanOrEqual(2);
    const usage: unknown[] = [];
    let cursor: string | null = null;
    do {
      const report = await app.inject(
        `/api/v1/viewers/seqviz/1/usage${cursor ? `?cursor=${cursor}` : ""}`,
      );
      expect(report.statusCode).toBe(200);
      const body: { items: unknown[]; nextCursor: string | null } =
        report.json();
      usage.push(...body.items);
      cursor = body.nextCursor;
    } while (cursor);
    expect(usage).toContainEqual(
      expect.objectContaining({
        docGuid: id,
        currentReferences: 1,
        historicalReferences: 1,
      }),
    );
  });

  it("publishes annotated GenBank input and refuses out-of-bounds features without advancing history", async () => {
    const id = await document();
    const gb = await readFile(
      new URL("../../../viewers/test-fixtures/construct.gb", import.meta.url),
    );
    const asset = await ingestAsset({
      principal: principal(),
      filename: "construct.gb",
      declaredMediaType: "application/octet-stream",
      bytes: gb,
    });
    assets.push(asset.id);
    const source = (options: Record<string, unknown>) =>
      `# Test\n\n:::{viewer} seqviz@1\n:alt: GenBank construct.\n\n${JSON.stringify({ inputs: { sequence: asset.sourcePath }, options })}\n:::`;
    const published = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${id}`,
      headers,
      payload: {
        baseRevision: 1,
        contentMyst: source({
          viewer: "both",
          enzymes: ["EcoRI"],
          zoom: { linear: 65 },
        }),
      },
    });
    expect(published.statusCode, published.body).toBe(200);
    const rejected = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${id}`,
      headers,
      payload: {
        baseRevision: 2,
        contentMyst: source({
          annotations: [{ name: "Outside", start: 99, end: 100 }],
        }),
      },
    });
    expect(rejected.statusCode, rejected.body).toBe(400);
    expect(rejected.json().diagnostics).toContainEqual(
      expect.objectContaining({
        code: "VIEWER_INPUT_INVALID",
        range: expect.any(Object),
      }),
    );
    expect(
      (await prisma.document.findUniqueOrThrow({ where: { id } }))
        .currentRevisionNumber,
    ).toBe(2);
    expect(
      await prisma.assetReference.count({
        where: { documentId: id, assetId: asset.id },
      }),
    ).toBe(1);
  });
  it("adds viewer guidance as a recoverable revision without replacing editorial additions", async () => {
    const guideId = "doc_A7KRM3V9WX";
    const sql = await readFile(
      new URL(
        "../../../packages/database/prisma/migrations/20261027000000_viewer_authoring_guide/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const rollback = new Error("rollback guide migration fixture");
    try {
      await prisma.$transaction(async (tx) => {
        const initial = "# Original authoring guide\n";
        const before = await tx.document.upsert({
          where: { id: guideId },
          update: {},
          create: {
            id: guideId,
            slug: `viewer-guide-${userId}`,
            title: "Authoring guide",
            documentType: "document_spec",
            createdBy: userId,
            contentMyst: initial,
            contentSha256: contentHash(initial),
            revisions: {
              create: {
                revisionNumber: 1,
                patch: documentPatchCodec.createPatch("", initial) as never,
                parentContentSha256: contentHash(""),
                contentSha256: contentHash(initial),
                editBaseRevisionNumber: 1,
                createdBy: userId,
              },
            },
          },
        });
        const custom =
          "# Authoring guide\n\nUser-authored instructions stay intact.\n";
        const version = before.currentRevisionNumber + 1;
        await tx.documentRevision.create({
          data: {
            documentId: guideId,
            revisionNumber: version,
            parentRevisionNumber: before.currentRevisionNumber,
            patch: documentPatchCodec.createPatch(
              before.contentMyst,
              custom,
            ) as never,
            parentContentSha256: before.contentSha256,
            contentSha256: contentHash(custom),
            editBaseRevisionNumber: before.currentRevisionNumber,
            createdBy: userId,
          },
        });
        await tx.document.update({
          where: { id: guideId },
          data: {
            contentMyst: custom,
            contentSha256: contentHash(custom),
            currentRevisionNumber: version,
          },
        });
        await tx.$executeRawUnsafe(sql);
        const after = await tx.document.findUniqueOrThrow({
          where: { id: guideId },
        });
        expect(after.contentMyst).toContain(
          "User-authored instructions stay intact.",
        );
        expect(after.contentMyst).toContain("viewers_list");
        expect((await reconstruct(guideId, version, tx)).contentMyst).toBe(
          custom,
        );
        expect((await reconstruct(guideId, version + 1, tx)).contentMyst).toBe(
          after.contentMyst,
        );
        await tx.$executeRawUnsafe(sql);
        expect(
          (await tx.document.findUniqueOrThrow({ where: { id: guideId } }))
            .currentRevisionNumber,
        ).toBe(version + 1);
        throw rollback;
      });
    } catch (error) {
      if (error !== rollback) throw error;
    }
  });
});
