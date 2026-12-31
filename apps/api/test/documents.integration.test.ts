import { createHash, randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { manualAiContextPrompt } from "@nucb/contracts";
import { unzipSync, zipSync } from "fflate";
import type { FastifyInstance, InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

dotenv.config({
  path: resolve(dirname(fileURLToPath(import.meta.url)), "../../../.env"),
  quiet: true,
});
const integration = describe.runIf(process.env.RUN_INTEGRATION === "1");

function testUser(displayName: string) {
  const id = randomUUID();
  return { id, displayName, email: `${displayName}-${id}@integration.example` };
}
const testUsers = {
  demoauthor: testUser("demoauthor"),
  demoreviewer: testUser("demoreviewer"),
  demoreader: testUser("demoreader"),
};
const testUserIds = Object.values(testUsers).map(({ id }) => id);

integration("document HTTP lifecycle", () => {
  const slug = `integration-${randomUUID()}`;
  const documentIds: string[] = [];
  const editorialGuideIds: string[] = [];
  const assetIds: string[] = [];
  const mcpGrantIds: string[] = [];
  const mcpClientIds: string[] = [];
  const sessionHashes: string[] = [];
  let app: FastifyInstance;
  let database: typeof import("@nucb/database");
  let editorialService: typeof import("../src/modules/editorial/service.js");
  let protocolService: typeof import("../src/modules/protocol/service.js");

  beforeAll(async () => {
    // These services import each other; concurrent dynamic imports can deadlock
    // Vitest's module loader before the application has initialized.
    const databaseModule = await import("@nucb/database");
    const applicationModule = await import("../src/app.js");
    const storeModule = await import("../src/modules/assets/store.js");
    const serviceModule = await import("../src/modules/editorial/service.js");
    const protocolModule = await import("../src/modules/protocol/service.js");
    storeModule.setAssetStoreForTests(new storeModule.MemoryAssetStore());
    database = databaseModule;
    editorialService = serviceModule;
    protocolService = protocolModule;
    app = applicationModule.buildApp();
    await database.prisma.user.createMany({
      data: Object.values(testUsers).map((user) => ({
        ...user,
        passwordHash: "integration-test-only",
        emailVerifiedAt: new Date(),
      })),
    });
    const sessionCookies = Object.fromEntries(
      await Promise.all(
        Object.entries(testUsers).map(async ([name, user]) => {
          const token = `integration-${name}-${randomUUID()}`;
          const hash = createHash("sha256").update(token).digest("hex");
          sessionHashes.push(hash);
          await database.prisma.webSession.create({
            data: {
              tokenHash: hash,
              userId: user.id,
              expiresAt: new Date(Date.now() + 60 * 60 * 1000),
            },
          });
          return [name, `nucb_session=${token}`] as const;
        }),
      ),
    );
    const rawInject = app.inject.bind(app);
    app.inject = ((options: InjectOptions) => {
      const headers = { ...(options.headers ?? {}) } as Record<string, string>;
      const requestedUser = headers["x-nucb-user"] ?? "demoauthor";
      delete headers["x-nucb-user"];
      if (!headers.authorization)
        headers.cookie = sessionCookies[requestedUser]!;
      return rawInject({ ...options, headers });
    }) as FastifyInstance["inject"];
  });

  afterAll(async () => {
    if (sessionHashes.length)
      await database.prisma.webSession.deleteMany({
        where: { tokenHash: { in: sessionHashes } },
      });
    if (documentIds.length)
      await database.prisma.assetReference.deleteMany({
        where: { documentId: { in: documentIds } },
      });
    if (assetIds.length)
      await database.prisma.asset.deleteMany({
        where: { id: { in: assetIds } },
      });
    if (mcpGrantIds.length)
      await database.prisma.mcpClientGrant.deleteMany({
        where: { id: { in: mcpGrantIds } },
      });
    if (mcpClientIds.length)
      await database.prisma.mcpOAuthClient.deleteMany({
        where: { id: { in: mcpClientIds } },
      });
    if (documentIds.length)
      await database.prisma.editorialDraftLink.deleteMany({
        where: {
          draft: {
            OR: [
              { documentId: { in: documentIds } },
              { targetDocGuid: { in: documentIds } },
            ],
          },
        },
      });
    if (documentIds.length)
      await database.prisma.editorialDraft.deleteMany({
        where: {
          OR: [
            { documentId: { in: documentIds } },
            { targetDocGuid: { in: documentIds } },
          ],
        },
      });
    if (documentIds.length)
      await database.prisma.draft.deleteMany({
        where: { targets: { some: { docGuid: { in: documentIds } } } },
      });
    if (documentIds.length)
      await database.prisma.document.deleteMany({
        where: { id: { in: documentIds } },
      });
    if (documentIds.length)
      await database.prisma.proposalEdit.deleteMany({
        where: { docGuid: { in: documentIds } },
      });
    if (editorialGuideIds.length)
      await database.prisma.editorialGuideVersion.deleteMany({
        where: { guideId: { in: editorialGuideIds } },
      });
    if (editorialGuideIds.length)
      await database.prisma.editorialGuide.deleteMany({
        where: { id: { in: editorialGuideIds } },
      });
    await database.prisma.user.deleteMany({
      where: { id: { in: testUserIds } },
    });
    await app.close();
    await database.prisma.$disconnect();
  });

  const makePublic = (id: string) =>
    database.prisma.document.update({
      where: { id },
      data: { isPublic: true },
    });

  it("lets only the owner reclassify a document, records history, and rejects stale type changes", async () => {
    const contentMyst = "# Reclassify me\n\nKeep this published text.\n";
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      payload: {
        slug: `reclassify-${randomUUID()}`,
        documentType: "component",
        contentMyst,
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const docGuid = created.json().id as string;
    documentIds.push(docGuid);
    await makePublic(docGuid);
    const url = `/api/v1/documents/${docGuid}`;
    const payload = {
      baseRevision: 1,
      contentMyst,
      documentType: "definition",
    };
    const denied = await app.inject({
      method: "PATCH",
      url,
      headers: { "x-nucb-user": "demoreviewer" },
      payload,
    });
    expect(denied.statusCode).toBe(403);
    const agent = await app.inject({
      method: "PATCH",
      url,
      headers: { authorization: "Bearer draft-bearer-without-web-session" },
      payload,
    });
    expect(agent.statusCode).toBe(401);
    const invalid = await app.inject({
      method: "PATCH",
      url,
      payload: { ...payload, documentType: "unknown" },
    });
    expect(invalid.statusCode).toBe(400);
    const changed = await app.inject({ method: "PATCH", url, payload });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json()).toMatchObject({
      documentType: "definition",
      currentVersion: 2,
      contentMyst,
    });
    const history = await app.inject({
      method: "GET",
      url: `${url}/revisions`,
    });
    expect(history.json().items[0]).toMatchObject({
      revision: 2,
      linesAdded: 0,
      linesDeleted: 0,
      changeSummary: "Change document type from Component to Definition",
    });
    const updatedContent = contentMyst + "\nA newer published edit.\n";
    const newer = await app.inject({
      method: "PATCH",
      url,
      payload: { baseRevision: 2, contentMyst: updatedContent },
    });
    expect(newer.statusCode, newer.body).toBe(200);
    const stale = await app.inject({
      method: "PATCH",
      url,
      payload: { ...payload, baseRevision: 2, documentType: "protocol" },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().code).toBe("DOCUMENT_ADVANCED");
    const current = await app.inject({ method: "GET", url });
    expect(current.json()).toMatchObject({
      documentType: "definition",
      contentMyst: updatedContent,
      currentVersion: 3,
    });
  });

  it("lists a newly created AI edit draft before any upload or agent submission", async () => {
    const guide = await database.prisma.editorialGuide.findFirstOrThrow({
      where: { deletedAt: null },
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      payload: {
        slug: `immediate-draft-${randomUUID()}`,
        documentType: "component",
        contentMyst: "# Immediate draft\n\nPublished text.\n",
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const docGuid = created.json().id as string;
    documentIds.push(docGuid);
    await makePublic(docGuid);
    const edited = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${docGuid}/ai-drafts`,
      payload: {
        assignedTo: testUsers.demoauthor.id,
        guideId: guide.id,
      },
    });
    expect(edited.statusCode, edited.body).toBe(201);
    const draftGuid = edited.json().draft.draftId as string;
    expect(
      await database.prisma.draft.findUniqueOrThrow({
        where: { id: draftGuid },
        include: { targets: { include: { candidate: true } } },
      }),
    ).toMatchObject({
      status: "in_progress",
      previewRevision: null,
      targets: [expect.objectContaining({ candidate: null })],
    });
    const draftsFor = async (user = "demoauthor") => {
      const listed = await app.inject({
        method: "GET",
        url: `/api/v1/documents/${docGuid}/drafts`,
        headers: { "x-nucb-user": user },
      });
      expect(listed.statusCode, listed.body).toBe(200);
      return listed.json().items;
    };
    const countFor = async (user = "demoauthor") => {
      const listed = await app.inject({
        method: "GET",
        url: "/api/v1/documents",
        headers: { "x-nucb-user": user },
      });
      expect(listed.statusCode, listed.body).toBe(200);
      return listed
        .json()
        .items.find((item: { id: string }) => item.id === docGuid).draftCount;
    };
    expect(await draftsFor()).toMatchObject([
      {
        draftGuid,
        subject: edited.json().draft.subject,
        reviewStatus: "saved",
        updatedAt: expect.any(String),
      },
    ]);
    expect(await countFor()).toBe(1);
    expect(await draftsFor("demoreviewer")).toEqual([]);
    expect(await countFor("demoreviewer")).toBe(0);
    const waiting = await app.inject({
      method: "GET",
      url: `/api/v1/editorial-drafts/${draftGuid}/preview`,
    });
    expect(waiting.statusCode, waiting.body).toBe(200);
    expect(waiting.json().documents[0].revision).toBe(0);
    const discarded = await app.inject({
      method: "POST",
      url: `/api/v1/editorial-drafts/${draftGuid}/preview/discard`,
    });
    expect(discarded.statusCode, discarded.body).toBe(200);
    expect(await draftsFor()).toEqual([]);
    expect(await countFor()).toBe(0);
    expect(
      (
        await database.prisma.document.findUniqueOrThrow({
          where: { id: docGuid },
        })
      ).contentMyst,
    ).toBe(created.json().contentMyst);
  });

  it("exchanges offline AI context without MCP, includes only direct context, and replaces referenced assets", async () => {
    const guide = await database.prisma.editorialGuide.findFirstOrThrow({
      where: { deletedAt: null },
    });
    const create = async () => {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/ai-document-drafts",
        payload: {
          assignedTo: testUsers.demoauthor.id,
          documentType: "component",
          guideId: guide.id,
        },
      });
      expect(response.statusCode, response.body).toBe(201);
      documentIds.push(response.json().document.id);
      return {
        docGuid: response.json().document.id as string,
        draftGuid: response.json().draft.draftId as string,
      };
    };
    const svg = (color: string) =>
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="${color}"/></svg>`,
      );
    const upload = async (
      draftGuid: string,
      files: Array<{ filename: string; bytes: Uint8Array }>,
      user = "demoauthor",
    ) => {
      const boundary = `context-${randomUUID()}`;
      const payload = Buffer.concat([
        ...files.flatMap((file) => [
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${file.filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
          ),
          Buffer.from(file.bytes),
          Buffer.from("\r\n"),
        ]),
        Buffer.from(`--${boundary}--\r\n`),
      ]);
      const result = await app.inject({
        method: "POST",
        url: `/api/v1/editorial-drafts/${draftGuid}/ai-context`,
        headers: {
          "content-type": `multipart/form-data; boundary=${boundary}`,
          "x-nucb-user": user,
        },
        payload,
      });
      const staged = await database.prisma.asset.findMany({
        where: { protocolDraftId: draftGuid },
        select: { id: true },
      });
      assetIds.push(
        ...staged
          .map((asset) => asset.id)
          .filter((id) => !assetIds.includes(id)),
      );
      return result;
    };
    const accept = async (draftGuid: string, workspaceRevision: number) => {
      const accepted = await app.inject({
        method: "POST",
        url: `/api/v1/editorial-drafts/${draftGuid}/preview/accept`,
        payload: { workspaceRevision },
      });
      expect(accepted.statusCode, accepted.body).toBe(200);
    };
    const linked = await create();
    const linkedUpload = await upload(linked.draftGuid, [
      {
        filename: "edited.zip",
        bytes: zipSync({
          [`returned/${linked.docGuid}.md`]: Buffer.from(
            "# Linked document\n\n![Linked](./assets/linked.svg)\n",
          ),
          "returned/assets/linked.svg": svg("green"),
          "returned/ignored.txt": Buffer.from("unrelated"),
        }),
      },
    ]);
    expect(linkedUpload.statusCode, linkedUpload.body).toBe(200);
    await accept(linked.draftGuid, linkedUpload.json().submittedRevision);
    const linkedDocument = await database.prisma.document.findUniqueOrThrow({
      where: { id: linked.docGuid },
    });
    const linkedAssetName = /assets\/([^)]*)/.exec(
      linkedDocument.contentMyst,
    )![1]!;

    const main = await create();
    const mainUpload = await upload(main.draftGuid, [
      {
        filename: `${main.docGuid}.md`,
        bytes: Buffer.from(
          `# Main document\n\n[Linked](/documents/${linked.docGuid})\n\n![Main](./assets/main.svg)\n`,
        ),
      },
      { filename: "main.svg", bytes: svg("red") },
      { filename: "unreferenced.png", bytes: Buffer.from("not an image") },
    ]);
    expect(mainUpload.statusCode, mainUpload.body).toBe(200);
    expect(mainUpload.json().ignoredFiles).toBe(1);
    expect(
      await database.prisma.document.findUnique({
        where: { id: main.docGuid },
      }),
    ).toBeNull();
    await accept(main.draftGuid, mainUpload.json().submittedRevision);
    const original = await database.prisma.document.findUniqueOrThrow({
      where: { id: main.docGuid },
    });
    const anchorFor = (content: string, revision: number, quote: string) => {
      const startOffset = content.indexOf(quote);
      const endOffset = startOffset + quote.length;
      return {
        format: "nucb-comment-anchor",
        version: 1,
        anchorRevision: revision,
        startOffset,
        endOffset,
        startAffinity: "after",
        endAffinity: "before",
        exactSource: quote,
        visibleQuote: quote,
        prefixSource: content.slice(
          Math.max(0, startOffset - 128),
          startOffset,
        ),
        suffixSource: content.slice(endOffset, endOffset + 128),
        blockType: null,
        blockPath: null,
        blockFingerprint: null,
      };
    };
    const publishedFeedback = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${main.docGuid}/comments`,
      payload: {
        body: "Explain the main figure.",
        baseRevision: original.currentRevisionNumber,
        anchor: anchorFor(
          original.contentMyst,
          original.currentRevisionNumber,
          "Main document",
        ),
      },
    });
    expect(publishedFeedback.statusCode, publishedFeedback.body).toBe(201);
    const resolvedFeedback = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${main.docGuid}/comments`,
      payload: {
        body: "Historical resolved feedback.",
        baseRevision: original.currentRevisionNumber,
        anchor: anchorFor(
          original.contentMyst,
          original.currentRevisionNumber,
          "Main document",
        ),
      },
    });
    expect(resolvedFeedback.statusCode, resolvedFeedback.body).toBe(201);
    const resolved = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${main.docGuid}/comments/${resolvedFeedback.json().id}/resolve`,
      payload: { rowVersion: resolvedFeedback.json().rowVersion },
    });
    expect(resolved.statusCode, resolved.body).toBe(200);
    const ignoredFeedback = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${main.docGuid}/comments`,
      payload: {
        body: "Historical ignored feedback.",
        baseRevision: original.currentRevisionNumber,
        anchor: anchorFor(
          original.contentMyst,
          original.currentRevisionNumber,
          "Main document",
        ),
      },
    });
    expect(ignoredFeedback.statusCode, ignoredFeedback.body).toBe(201);
    const ignored = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${main.docGuid}/comments/${ignoredFeedback.json().id}/ignore`,
      payload: { rowVersion: ignoredFeedback.json().rowVersion },
    });
    expect(ignored.statusCode, ignored.body).toBe(200);
    const mainAssetName = /assets\/([^)]*)/.exec(original.contentMyst)![1]!;
    const edited = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${main.docGuid}/ai-drafts`,
      payload: {
        assignedTo: testUsers.demoauthor.id,
        guideId: guide.id,
      },
    });
    expect(edited.statusCode, edited.body).toBe(201);
    const draftGuid = edited.json().draft.draftId as string;
    const endpoint = `/api/v1/editorial-drafts/${draftGuid}/ai-context`;
    const denied = await app.inject({
      method: "GET",
      url: endpoint,
      headers: { "x-nucb-user": "demoreviewer" },
    });
    expect(denied.statusCode).toBe(404);
    const downloaded = await app.inject({ method: "GET", url: endpoint });
    expect(downloaded.statusCode, downloaded.body).toBe(200);
    expect(downloaded.headers["content-disposition"]).toContain(
      `${draftGuid}-ai-context.zip`,
    );
    const files = unzipSync(downloaded.rawPayload);
    expect(Buffer.from(files[`${main.docGuid}.md`]!).toString()).toBe(
      original.contentMyst,
    );
    expect(Buffer.from(files[`context/${linked.docGuid}.md`]!).toString()).toBe(
      linkedDocument.contentMyst,
    );
    expect(
      files[`context/${database.DOCUMENT_TYPE_GUIDE_IDS.component}.md`],
    ).toBeDefined();
    expect(files[`assets/${mainAssetName}`]).toBeDefined();
    expect(files[`assets/${linkedAssetName}`]).toBeUndefined();
    const metadata = JSON.parse(
      Buffer.from(files["ai-context.json"]!).toString(),
    );
    expect(metadata).toMatchObject({
      draftGuid,
      docGuid: main.docGuid,
      commentsFile: "comments.md",
      promptFile: "PROMPT.txt",
      comments: {
        closed: expect.any(Array),
        draft: [
          expect.objectContaining({
            sourceCommentId: publishedFeedback.json().id,
            origin: "inherited",
            body: "Explain the main figure.",
            disposition: "open",
            author: {
              id: testUsers.demoauthor.id,
              displayName: "demoauthor",
            },
            safeExcerpt: "Main document",
          }),
        ],
      },
    });
    const authoringGuide = await database.prisma.document.findUniqueOrThrow({
      where: { id: database.DOCUMENT_AUTHORING_GUIDE_ID },
    });
    expect(authoringGuide.documentType).toBe("document_spec");
    expect(metadata.authoringGuide).toEqual({
      docGuid: authoringGuide.id,
      name: authoringGuide.title,
      revision: authoringGuide.currentRevisionNumber,
      contentSha256: authoringGuide.contentSha256,
      file: `context/${authoringGuide.id}.md`,
    });
    expect(Buffer.from(files[metadata.authoringGuide.file]!).toString()).toBe(
      authoringGuide.contentMyst,
    );
    expect(Buffer.from(files["README.txt"]!).toString()).toContain(
      metadata.authoringGuide.file,
    );
    expect(Buffer.from(files["PROMPT.txt"]!).toString()).toContain(
      "authoringGuide.file",
    );
    expect(metadata.comments.draft).toHaveLength(1);
    expect(metadata.comments.document).toBeUndefined();
    expect(metadata.comments.closed).toHaveLength(2);
    for (const closedFeedback of [resolvedFeedback, ignoredFeedback]) {
      expect(Buffer.from(files["ai-context.json"]!).toString()).toContain(
        closedFeedback.json().id,
      );
      expect(Buffer.from(files["comments.md"]!).toString()).toContain(
        closedFeedback.json().body,
      );
    }
    expect(Buffer.from(files["comments.md"]!).toString()).toContain(
      "Explain the main figure.",
    );
    expect(Buffer.from(files["comments.md"]!).toString()).toContain(
      "> Main document",
    );
    expect(Buffer.from(files["PROMPT.txt"]!).toString()).toBe(
      manualAiContextPrompt(draftGuid) + "\n",
    );
    expect(Buffer.from(files["README.txt"]!).toString()).toContain(
      "Read comments.md",
    );

    // Independently existing legacy drafts must not exchange their archives.
    // Ordinary AI setup now resumes the current draft, so explicitly construct
    // the older independent copy this compatibility check is exercising.
    const otherDraftGuid = database.draftGuid();
    const sourceDocument = await database.prisma.document.findUniqueOrThrow({
      where: { id: main.docGuid },
    });
    await database.prisma.draft.create({
      data: {
        id: otherDraftGuid,
        assignedTo: testUsers.demoauthor.id,
        createdBy: testUsers.demoauthor.id,
        instructions: "Legacy independent work",
        targets: {
          create: {
            docGuid: main.docGuid,
            operation: "update",
            baseVersion: sourceDocument.currentRevisionNumber,
            baseSha256: sourceDocument.contentSha256,
          },
        },
      },
    });
    const wrongDraft = await upload(otherDraftGuid, [
      { filename: "wrong-draft.zip", bytes: downloaded.rawPayload },
    ]);
    expect(wrongDraft.statusCode).toBe(409);
    expect(wrongDraft.json().code).toBe("AI_CONTEXT_DRAFT_MISMATCH");
    expect(
      await database.prisma.draft.findUniqueOrThrow({
        where: { id: otherDraftGuid },
      }),
    ).toMatchObject({
      status: "ready",
      workspaceRevision: 0,
      previewRevision: null,
    });
    const wrongDocument = await upload(draftGuid, [
      {
        filename: `${main.docGuid}.md`,
        bytes: Buffer.from("# Wrong document"),
      },
      {
        filename: "ai-context.json",
        bytes: Buffer.from(
          JSON.stringify({ draftGuid, docGuid: linked.docGuid }),
        ),
      },
    ]);
    expect(wrongDocument.statusCode).toBe(409);
    expect(wrongDocument.json().code).toBe("AI_CONTEXT_DRAFT_MISMATCH");
    const invalidManifest = await upload(draftGuid, [
      { filename: "ai-context.json", bytes: Buffer.from("not json") },
    ]);
    expect(invalidManifest.statusCode).toBe(400);
    expect(invalidManifest.json().code).toBe("AI_CONTEXT_MANIFEST_INVALID");

    const forbiddenUpload = await upload(
      draftGuid,
      [
        {
          filename: `${main.docGuid}.md`,
          bytes: Buffer.from("# Wrong requester"),
        },
      ],
      "demoreviewer",
    );
    expect(forbiddenUpload.statusCode).toBe(404);
    const missing = await upload(draftGuid, [
      { filename: "ignored.md", bytes: Buffer.from("# Unrelated") },
    ]);
    expect(missing.statusCode).toBe(400);
    expect(missing.json().code).toBe("AI_CONTEXT_DOCUMENT_MISSING");
    const missingAsset = await upload(draftGuid, [
      {
        filename: `${main.docGuid}.md`,
        bytes: Buffer.from("# Main\n\n![Missing](./assets/missing.svg)"),
      },
    ]);
    expect(missingAsset.statusCode).toBe(409);
    expect(missingAsset.json().code).toBe("ASSET_REFERENCE_MISSING");
    const badEncoding = await upload(draftGuid, [
      { filename: `${main.docGuid}.md`, bytes: Uint8Array.of(0xff) },
    ]);
    expect(badEncoding.statusCode).toBe(400);
    expect(badEncoding.json().code).toBe("DOCUMENT_ENCODING_INVALID");
    const returnedFiles = [
      { filename: "context.zip", bytes: downloaded.rawPayload },
      {
        filename: `${main.docGuid}.md`,
        bytes: Buffer.from(original.contentMyst + "\nEdited offline.\n"),
      },
      { filename: mainAssetName, bytes: svg("blue") },
      {
        filename: "ignored.png",
        bytes: Buffer.from("invalid but unreferenced"),
      },
      {
        filename: `${linked.docGuid}.md`,
        bytes: Buffer.from("# Must be ignored"),
      },
    ];
    const imported = await upload(draftGuid, returnedFiles);
    expect(imported.statusCode, imported.body).toBe(200);
    expect(imported.json()).toMatchObject({
      status: "submitted",
      uploadedAssets: 1,
    });
    const preview = await app.inject({
      method: "GET",
      url: `/api/v1/editorial-drafts/${draftGuid}/preview`,
    });
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json()).toMatchObject({ reviewStatus: "awaiting_review" });
    expect(preview.json().documents[0].contentMyst).toContain(
      "Edited offline.",
    );
    expect(preview.json().documents[0].contentMyst).not.toContain(
      mainAssetName,
    );
    const candidate = preview.json().documents[0];
    const draftFeedback = await app.inject({
      method: "POST",
      url: `/api/v1/editorial-drafts/${draftGuid}/preview/documents/${main.docGuid}/comments`,
      payload: {
        body: "Clarify the offline edit.",
        baseRevision: candidate.revision,
        anchor: anchorFor(
          candidate.contentMyst,
          candidate.revision,
          "Edited offline.",
        ),
      },
    });
    expect(draftFeedback.statusCode, draftFeedback.body).toBe(201);
    let latestFeedbackSequence = draftFeedback.json().feedbackSequence;
    for (const action of ["resolve", "ignore"]) {
      const comment = await app.inject({
        method: "POST",
        url: `/api/v1/editorial-drafts/${draftGuid}/preview/documents/${main.docGuid}/comments`,
        payload: {
          body: `Closed draft feedback: ${action}.`,
          baseRevision: candidate.revision,
          anchor: anchorFor(
            candidate.contentMyst,
            candidate.revision,
            "Edited offline.",
          ),
        },
      });
      expect(comment.statusCode, comment.body).toBe(201);
      const closed = await app.inject({
        method: "POST",
        url: `/api/v1/editorial-drafts/${draftGuid}/preview/documents/${main.docGuid}/comments/${comment.json().id}/${action}`,
        payload: { rowVersion: comment.json().rowVersion },
      });
      expect(closed.statusCode, closed.body).toBe(200);
      latestFeedbackSequence = closed.json().feedbackSequence;
    }
    const otherSubmitted = await upload(otherDraftGuid, [
      {
        filename: `${main.docGuid}.md`,
        bytes: Buffer.from(original.contentMyst + "\nAnother draft's edit.\n"),
      },
    ]);
    expect(otherSubmitted.statusCode, otherSubmitted.body).toBe(200);
    const otherPreview = await app.inject({
      method: "GET",
      url: `/api/v1/editorial-drafts/${otherDraftGuid}/preview`,
    });
    const otherCandidate = otherPreview.json().documents[0];
    const privateFeedback = await app.inject({
      method: "POST",
      url: `/api/v1/editorial-drafts/${otherDraftGuid}/preview/documents/${main.docGuid}/comments`,
      payload: {
        body: "Feedback on another draft must not leak.",
        baseRevision: otherCandidate.revision,
        anchor: anchorFor(
          otherCandidate.contentMyst,
          otherCandidate.revision,
          "Main document",
        ),
      },
    });
    expect(privateFeedback.statusCode, privateFeedback.body).toBe(201);
    const latestContext = await app.inject({ method: "GET", url: endpoint });
    expect(latestContext.statusCode, latestContext.body).toBe(200);
    const latestFiles = unzipSync(latestContext.rawPayload);
    const latestMetadata = JSON.parse(
      Buffer.from(latestFiles["ai-context.json"]!).toString(),
    );
    expect(latestMetadata.comments.draft).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: draftFeedback.json().id,
          body: "Clarify the offline edit.",
          disposition: "open",
          currentAnchor: expect.objectContaining({
            visibleQuote: "Edited offline.",
          }),
          history: expect.arrayContaining([
            expect.objectContaining({ eventType: "created" }),
          ]),
        }),
      ]),
    );
    expect(latestMetadata.comments.draft).toHaveLength(2);
    expect(latestMetadata.comments.document).toBeUndefined();
    expect(latestMetadata.comments.closed).toHaveLength(4);
    for (const filename of ["comments.md", "ai-context.json"]) {
      expect(Buffer.from(latestFiles[filename]!).toString()).toContain(
        "Closed draft feedback:",
      );
    }
    expect(Buffer.from(latestFiles["comments.md"]!).toString()).not.toContain(
      "Feedback on another draft must not leak.",
    );
    expect(latestMetadata.feedbackSequence).toBe(latestFeedbackSequence);
    expect(Buffer.from(latestFiles["comments.md"]!).toString()).toContain(
      "Clarify the offline edit.",
    );
    expect(
      await database.prisma.asset.count({
        where: { protocolDraftId: draftGuid },
      }),
    ).toBe(1);
    expect(
      (
        await database.prisma.document.findUniqueOrThrow({
          where: { id: linked.docGuid },
        })
      ).contentMyst,
    ).toBe(linkedDocument.contentMyst);
    expect(
      (
        await database.prisma.document.findUniqueOrThrow({
          where: { id: main.docGuid },
        })
      ).contentMyst,
    ).toBe(original.contentMyst);
    // Retrying or revising the same local filename reuses immutable staged bytes.
    const retried = await upload(draftGuid, returnedFiles);
    expect(retried.statusCode, retried.body).toBe(200);
    expect(
      await database.prisma.asset.count({
        where: { protocolDraftId: draftGuid },
      }),
    ).toBe(1);
    await accept(draftGuid, retried.json().submittedRevision);
    const closed = await app.inject({ method: "GET", url: endpoint });
    expect(closed.statusCode).toBe(409);
  });

  it("limits the My documents scope to the signed-in author", async () => {
    const authorDocument = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      headers: { "x-nucb-user": "demoauthor" },
      payload: {
        slug: `demoauthor-library-${randomUUID()}`,
        documentType: "component",
        contentMyst: "# Demoauthor's document\n",
      },
    });
    const reviewerDocument = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      headers: { "x-nucb-user": "demoreviewer" },
      payload: {
        slug: `demoreviewer-library-${randomUUID()}`,
        documentType: "component",
        contentMyst: "# Demoreviewer's document\n",
      },
    });
    expect(authorDocument.statusCode, authorDocument.body).toBe(201);
    expect(reviewerDocument.statusCode, reviewerDocument.body).toBe(201);
    documentIds.push(
      authorDocument.json().id as string,
      reviewerDocument.json().id as string,
    );

    const mine = await app.inject({
      method: "GET",
      url: "/api/v1/documents?scope=mine",
      headers: { "x-nucb-user": "demoreviewer" },
    });
    expect(mine.statusCode, mine.body).toBe(200);
    const reviewerDocumentIds = mine
      .json()
      .items.map((document: { id: string }) => document.id);
    expect(reviewerDocumentIds).toContain(reviewerDocument.json().id);
    expect(reviewerDocumentIds).not.toContain(authorDocument.json().id);
  });

  it("lists only the shared guidelines and style guides for available types", async () => {
    const listed = await app.inject({
      method: "GET",
      url: "/api/v1/documents",
    });
    expect(listed.statusCode, listed.body).toBe(200);
    const listedIds = listed
      .json()
      .items.map((document: { id: string }) => document.id);
    for (const id of [
      database.DOCUMENT_AUTHORING_GUIDE_ID,
      database.DOCUMENT_TYPE_GUIDE_IDS.component,
      database.DOCUMENT_TYPE_GUIDE_IDS.definition,
    ])
      expect(listedIds).toContain(id);
    for (const type of [
      "protocol",
      "component_summary",
      "guide",
      "document_spec",
    ] as const)
      expect(listedIds).not.toContain(database.DOCUMENT_TYPE_GUIDE_IDS[type]);
  });

  it("lets any account review proposals for a style guide", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      headers: { "x-nucb-user": "demoauthor" },
      payload: {
        slug: `specification-${randomUUID()}`,
        documentType: "document_spec",
        contentMyst: "# Collaborative style guide\n\nOriginal text.\n",
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const documentId = created.json().id as string;
    documentIds.push(documentId);
    await makePublic(documentId);

    const proposed = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${documentId}/proposals`,
      headers: { "x-nucb-user": "demoreviewer" },
      payload: {
        baseRevision: 1,
        contentMyst: "# Collaborative style guide\n\nRevised text.\n",
      },
    });
    expect(proposed.statusCode, proposed.body).toBe(201);

    const review = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${documentId}/proposals/${proposed.json().id}/review`,
      headers: { "x-nucb-user": "demoreader" },
    });
    expect(review.statusCode, review.body).toBe(200);
  });

  it("creates and retrieves a Definition document", async () => {
    const contentMyst =
      "# Operating envelope\n\nThe conditions under which a component operates.\n";
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      payload: {
        slug: `definition-${randomUUID()}`,
        documentType: "definition",
        contentMyst,
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const documentId = created.json().id as string;
    documentIds.push(documentId);
    const fetched = await app.inject({
      method: "GET",
      url: `/api/v1/documents/${documentId}`,
    });
    expect(fetched.statusCode, fetched.body).toBe(200);
    expect(fetched.json()).toMatchObject({
      documentType: "definition",
      title: "Operating envelope",
      contentMyst,
      currentVersion: 1,
    });
  });

  it("returns each published comment once across cursor pages", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      payload: {
        slug: `paged-feedback-${randomUUID()}`,
        documentType: "definition",
        contentMyst: "# Paged feedback\n\nA document with two comments.\n",
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const documentId = created.json().id as string;
    documentIds.push(documentId);
    const endpoint = `/api/v1/documents/${documentId}/comments`;
    const commentIds: string[] = [];
    for (const body of ["First comment", "Second comment"]) {
      const comment = await app.inject({
        method: "POST",
        url: endpoint,
        payload: { body, baseRevision: 1, anchor: null },
      });
      expect(comment.statusCode, comment.body).toBe(201);
      commentIds.push(comment.json().id);
    }

    const first = await app.inject({
      method: "GET",
      url: `${endpoint}?limit=1`,
    });
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json().items).toHaveLength(1);
    const firstId = first.json().items[0].id;
    expect(first.json().nextCursor).toBe(firstId);
    const second = await app.inject({
      method: "GET",
      url: `${endpoint}?limit=1&cursor=${firstId}`,
    });
    expect(second.statusCode, second.body).toBe(200);
    expect(second.json().items).toHaveLength(1);
    expect(second.json().nextCursor).toBeNull();
    expect([firstId, second.json().items[0].id].sort()).toEqual(
      commentIds.sort(),
    );
  });

  it.each(["component", "definition", "document_spec"] as const)(
    "creates %s AI drafts without a live placeholder document",
    async (documentType) => {
      const guide = await database.prisma.editorialGuide.findFirstOrThrow({
        where: { deletedAt: null },
      });
      const assignedTo = testUsers.demoauthor.id;
      const created = await app.inject({
        method: "POST",
        url: "/api/v1/ai-document-drafts",
        headers: { "x-nucb-user": "demoauthor" },
        payload: {
          assignedTo,
          documentType,
          guideId: guide.id,
        },
      });
      expect(created.statusCode, created.body).toBe(201);
      expect(created.json().document).toMatchObject({
        owner: "demoauthor",
        canEditDirectly: false,
        documentType,
        currentVersion: 0,
      });
      const documentId = created.json().document.id as string;
      documentIds.push(documentId);
      expect(
        await database.prisma.document.findUnique({
          where: { id: documentId },
        }),
      ).toBeNull();
      const listed = await app.inject({
        method: "GET",
        url: "/api/v1/drafts/new-documents",
      });
      expect(listed.statusCode, listed.body).toBe(200);
      expect(listed.json().items).toContainEqual(
        expect.objectContaining({
          draftGuid: created.json().draft.draftId,
          reviewStatus: null,
        }),
      );
      const context = await app.inject({
        method: "GET",
        url: `/api/v1/editorial-drafts/${created.json().draft.draftId}/ai-context`,
      });
      expect(context.statusCode, context.body).toBe(200);
      expect(context.headers["content-type"]).toBe("application/zip");
      const files = unzipSync(context.rawPayload);
      expect(Buffer.from(files[`${documentId}.md`]!).toString()).toBe(
        `# Untitled ${created.json().document.title.replace(/^Untitled /, "")}\n`,
      );
      expect(
        files[`context/${database.DOCUMENT_TYPE_GUIDE_IDS[documentType]}.md`],
      ).toBeDefined();
      const createDraft = await database.prisma.draft.findUniqueOrThrow({
        where: { id: created.json().draft.draftId as string },
        include: { targets: true },
      });
      expect(createDraft.targets).toEqual([
        expect.objectContaining({
          docGuid: documentId,
          operation: "create",
          documentType,
          baseVersion: null,
        }),
      ]);
    },
  );

  it("publishes a submitted Draft when the requester owns the document", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      headers: { "x-nucb-user": "demoauthor" },
      payload: {
        slug: `draft-auto-accept-${randomUUID()}`,
        documentType: "component",
        contentMyst: "# Auto-accept Draft\n\nOriginal.\n",
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const documentId = created.json().id as string;
    documentIds.push(documentId);
    await makePublic(documentId);
    const document = await database.prisma.document.findUniqueOrThrow({
      where: { id: documentId },
    });
    const clientId = `https://auto-accept.example/${randomUUID()}`;
    mcpClientIds.push(clientId);
    await database.prisma.mcpOAuthClient.create({
      data: { id: clientId, name: "Auto-accept agent", redirectUris: [] },
    });
    const scopes = ["drafts:read", "proposals:create"];
    const grant = await database.prisma.mcpClientGrant.create({
      data: {
        userId: testUsers.demoauthor.id,
        clientId,
        clientName: "Auto-accept agent",
        scopes,
        resource: "http://localhost:3000/mcp",
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    mcpGrantIds.push(grant.id);
    const draft = await database.prisma.draft.create({
      data: {
        id: database.draftGuid(),
        instructions: "Update the document.",
        permittedContext: [documentId],
        assignedTo: testUsers.demoauthor.id,
        createdBy: testUsers.demoauthor.id,
        expiresAt: new Date(Date.now() + 60_000),
        targets: {
          create: {
            operation: "update",
            docGuid: documentId,
            baseVersion: document.currentRevisionNumber,
            baseSha256: document.contentSha256,
          },
        },
      },
    });
    const principal = {
      userId: testUsers.demoauthor.id,
      displayName: "demoauthor",
      channel: "mcp" as const,
      scopes: new Set(scopes),
      clientGrantId: grant.id,
      clientName: "Auto-accept agent",
    };
    const opened = await protocolService.draftOpen(principal, draft.id);
    if (!("bearer" in opened)) throw new Error("Draft did not open");
    const staged = await app.inject({
      method: "PUT",
      url: `/drafts/${draft.id}/documents/${documentId}.md`,
      headers: {
        authorization: `Bearer ${opened.bearer}`,
        "content-type": "text/markdown",
      },
      payload: "# Auto-accept Draft\n\nUpdated by the agent.\n",
    });
    expect(staged.statusCode, staged.body).toBe(200);
    const prepared = await protocolService.draftSubmitChange(
      principal,
      draft.id,
    );
    expect(prepared.targets[0]).toMatchObject({ acceptAction: "publish" });
    const draftsFor = async (user: string) => {
      const drafts = await app.inject({
        method: "GET",
        url: `/api/v1/documents/${documentId}/drafts`,
        headers: { "x-nucb-user": user },
      });
      expect(drafts.statusCode, drafts.body).toBe(200);
      return drafts.json().items as Array<{ draftGuid: string }>;
    };
    const draftCountFor = async (user: string) => {
      const list = await app.inject({
        method: "GET",
        url: "/api/v1/documents",
        headers: { "x-nucb-user": user },
      });
      return list
        .json()
        .items.find((item: { id: string }) => item.id === documentId)
        .draftCount as number;
    };
    expect(await draftsFor("demoauthor")).toMatchObject([
      { draftGuid: draft.id, reviewStatus: "awaiting_review" },
    ]);
    expect(await draftCountFor("demoauthor")).toBe(1);
    // Drafts are private to the requester.
    expect(await draftsFor("demoreviewer")).toEqual([]);
    expect(await draftCountFor("demoreviewer")).toBe(0);
    const approved = await app.inject({
      method: "POST",
      url: `/api/v1/editorial-drafts/${draft.id}/preview/accept`,
      headers: { "x-nucb-user": "demoauthor" },
      payload: { workspaceRevision: prepared.submittedRevision },
    });
    expect(approved.statusCode, approved.body).toBe(200);
    expect(approved.json()).toMatchObject({
      draftGuid: draft.id,
      status: "committed",
      proposals: [
        {
          docGuid: documentId,
          status: "accepted",
          autoAccepted: true,
          autoAcceptError: null,
        },
      ],
    });
    expect(
      await database.prisma.document.findUniqueOrThrow({
        where: { id: documentId },
        select: { currentRevisionNumber: true, contentMyst: true },
      }),
    ).toEqual({
      currentRevisionNumber: 2,
      contentMyst: "# Auto-accept Draft\n\nUpdated by the agent.\n",
    });
    expect(await draftsFor("demoauthor")).toEqual([]);
    expect(await draftCountFor("demoauthor")).toBe(0);
  });

  it("lets the owner save directly with a canonical asset and rejects non-owner direct changes", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      headers: { "x-nucb-user": "demoauthor" },
      payload: {
        slug: `assets-${randomUUID()}`,
        documentType: "component",
        contentMyst: "# Asset document\n",
      },
    });
    expect(created.statusCode).toBe(201);
    const documentId = created.json().id as string;
    documentIds.push(documentId);
    await makePublic(documentId);

    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    async function upload(name: string, user = "demoauthor") {
      const boundary = `nucb-${randomUUID()}`;
      const payload = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: image/png\r\n\r\n`,
        ),
        png,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      return app.inject({
        method: "POST",
        url: `/documents/${documentId}/assets`,
        headers: {
          "x-nucb-user": user,
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      });
    }

    const uploaded = await upload("tiny plot.png");
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    const asset = uploaded.json();
    assetIds.push(asset.name);
    expect(asset).toMatchObject({
      mediaType: "image/png",
    });
    expect(asset.name).toMatch(/^asset_[A-Z1-9]{10}_[A-Z2-7]{10,26}\.png$/);
    expect(asset.sourcePath).toBe(`./assets/${asset.name}`);

    const ownerView = await app.inject({
      method: "GET",
      url: `/api/v1/documents/${documentId}`,
      headers: { "x-nucb-user": "demoauthor" },
    });
    expect(ownerView.json()).toMatchObject({
      owner: "demoauthor",
      canEditDirectly: true,
    });
    const nonOwnerView = await app.inject({
      method: "GET",
      url: `/api/v1/documents/${documentId}`,
      headers: { "x-nucb-user": "demoreviewer" },
    });
    expect(nonOwnerView.json().canEditDirectly).toBe(false);

    const saved = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${documentId}`,
      headers: { "x-nucb-user": "demoauthor" },
      payload: {
        baseRevision: 1,
        contentMyst: `# Asset document\n\n![Tiny plot](${asset.sourcePath})\n`,
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);

    const content = await app.inject({
      method: "GET",
      url: `/assets/${asset.name}`,
    });
    expect(content.statusCode).toBe(200);
    expect(content.headers["x-content-type-options"]).toBe("nosniff");
    expect(content.headers["cache-control"]).toBe("private, no-store");
    expect(content.rawPayload).toEqual(png);

    const visibility = (isPublic: boolean) =>
      app.inject({
        method: "PATCH",
        url: `/api/v1/documents/${documentId}/visibility`,
        payload: { isPublic },
      });
    expect((await visibility(false)).statusCode).toBe(200);
    const assetUrl = `/assets/${asset.name}`;
    expect((await app.inject({ url: assetUrl })).statusCode).toBe(200);
    const hiddenAsset = await app.inject({
      url: assetUrl,
      headers: { "x-nucb-user": "demoreviewer" },
    });
    expect(hiddenAsset.statusCode).toBe(404);
    expect((await visibility(true)).statusCode).toBe(200);

    const forbiddenUpload = await upload("private.png", "demoreviewer");
    expect(forbiddenUpload.statusCode).toBe(403);
    expect(forbiddenUpload.json().code).toBe("DOCUMENT_OWNER_REQUIRED");
    const forbidden = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${documentId}`,
      headers: { "x-nucb-user": "demoreviewer" },
      payload: {
        baseRevision: 2,
        contentMyst:
          "# Asset document\n\nThe reviewer changed this directly.\n",
      },
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().code).toBe("DOCUMENT_OWNER_REQUIRED");

    const removed = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${documentId}`,
      headers: { "x-nucb-user": "demoauthor" },
      payload: {
        baseRevision: 2,
        contentMyst: "# Asset document\n\nImage removed.\n",
      },
    });
    expect(removed.statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/assets/${asset.name}`,
        })
      ).statusCode,
    ).toBe(200);
  });

  it("stages an MCP image through a single-use raw multipart capability", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      headers: { "x-nucb-user": "demoauthor" },
      payload: {
        slug: `mcp-assets-${randomUUID()}`,
        documentType: "component",
        contentMyst: "# MCP asset document\n",
      },
    });
    expect(created.statusCode).toBe(201);
    const documentId = created.json().id as string;
    documentIds.push(documentId);

    const guide = await database.prisma.editorialGuide.create({
      data: {
        title: "MCP upload guide",
        createdBy: testUsers.demoauthor.id,
      },
    });
    editorialGuideIds.push(guide.id);
    const clientId = `https://codex.example/${randomUUID()}`;
    mcpClientIds.push(clientId);
    await database.prisma.mcpOAuthClient.create({
      data: { id: clientId, name: "Codex", redirectUris: [] },
    });
    const grant = await database.prisma.mcpClientGrant.create({
      data: {
        userId: testUsers.demoauthor.id,
        clientId,
        clientName: "Codex",
        scopes: ["assets:propose"],
        resource: "http://localhost:3000/mcp",
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    mcpGrantIds.push(grant.id);
    const draft = await database.prisma.editorialDraft.create({
      data: {
        id: database.draftGuid(),
        subject: "Add a raw image",
        instructions: "Add the supplied image.",
        documentId,
        guideId: guide.id,
        guideVersion: 1,
        assignedTo: testUsers.demoauthor.id,
        createdBy: testUsers.demoauthor.id,
      },
    });

    const started = await editorialService.assetUploadStart(
      {
        userId: testUsers.demoauthor.id,
        displayName: "demoauthor",
        channel: "mcp",
        scopes: new Set(["assets:propose"]),
        clientGrantId: grant.id,
        clientName: "Codex",
      },
      {
        draftId: draft.id,
        filename: "raw plot.png",
        mediaType: "image/png",
      },
    );
    assetIds.push(started.assetId);
    expect(started).toMatchObject({
      transport: "multipart/form-data",
      fileField: "file",
      draftId: draft.id,
      proposalCreated: false,
      liveDocumentChanged: false,
    });
    expect(started.instructions).toContain("Do not base64-encode");

    const encodedAttempt = await app.inject({
      method: "POST",
      url: `/api/v1/assets/${started.assetId}/mcp-upload`,
      headers: {
        authorization: `Bearer ${started.uploadToken}`,
        "content-type": "application/json",
      },
      payload: { dataBase64: "iVBORw0KGgo=" },
    });
    expect(encodedAttempt.statusCode).toBe(415);
    expect(encodedAttempt.json().code).toBe("BINARY_UPLOAD_REQUIRED");

    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    const boundary = `nucb-${randomUUID()}`;
    const payload = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="raw plot.png"\r\nContent-Type: image/png\r\n\r\n`,
      ),
      png,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const upload = () =>
      app.inject({
        method: "POST",
        url: `/api/v1/assets/${started.assetId}/mcp-upload`,
        headers: {
          authorization: `Bearer ${started.uploadToken}`,
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      });

    const uploaded = await upload();
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    expect(uploaded.json()).toMatchObject({
      id: started.assetId,
      status: "staged",
      mediaType: "image/png",
      width: 1,
      height: 1,
    });
    expect(uploaded.json().sourcePath).toMatch(
      /^\.\/assets\/asset_[A-Z1-9]{10}\/raw-plot\.png$/,
    );

    const reused = await upload();
    expect(reused.statusCode).toBe(409);
    expect(reused.json().code).toBe("ASSET_UPLOAD_CAPABILITY_USED");
  });

  it.each([
    ["component", "Component"],
    ["component_summary", "Component Summary"],
    ["definition", "Definition"],
  ] as const)(
    "exposes the %s style guide through Draft-authorized source URLs",
    async (documentType, label) => {
      const docGuid = database.documentGuid();
      documentIds.push(docGuid);
      const clientId = `https://claude.example/${randomUUID()}`;
      mcpClientIds.push(clientId);
      await database.prisma.mcpOAuthClient.create({
        data: { id: clientId, name: "Claude Code", redirectUris: [] },
      });
      const grant = await database.prisma.mcpClientGrant.create({
        data: {
          userId: testUsers.demoauthor.id,
          clientId,
          clientName: "Claude Code",
          scopes: ["drafts:read"],
          resource: "http://localhost:3000/mcp",
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      mcpGrantIds.push(grant.id);
      const draft = await database.prisma.draft.create({
        data: {
          id: database.draftGuid(),
          instructions: `Create a ${label} document.`,
          assignedTo: testUsers.demoauthor.id,
          createdBy: testUsers.demoauthor.id,
          expiresAt: new Date(Date.now() + 60_000),
          targets: {
            create: {
              operation: "create",
              docGuid,
              documentType,
            },
          },
        },
      });
      const opened = await protocolService.draftOpen(
        {
          userId: testUsers.demoauthor.id,
          displayName: "demoauthor",
          channel: "mcp",
          scopes: new Set(["drafts:read"]),
          clientGrantId: grant.id,
          clientName: "Claude Code",
        },
        draft.id,
      );
      if (!("bearer" in opened)) throw new Error("Draft did not open");
      const specification = await database.prisma.document.findUniqueOrThrow({
        where: { id: database.DOCUMENT_TYPE_GUIDE_IDS[documentType] },
      });
      const specificationUrl = `http://localhost:3000/drafts/${draft.id}/sources/${database.DOCUMENT_TYPE_GUIDE_IDS[documentType]}.md`;
      expect(opened.targets[0]).toMatchObject({
        operation: "create",
        docGuid,
        documentType,
        documentSpecification: {
          docGuid: database.DOCUMENT_TYPE_GUIDE_IDS[documentType],
          name: specification.title,
          contentUrl: specificationUrl,
        },
      });
      const headers = { authorization: `Bearer ${opened.bearer}` };
      const manifest = await app.inject({
        method: "GET",
        url: `/drafts/${draft.id}`,
        headers,
      });
      expect(manifest.statusCode, manifest.body).toBe(200);
      expect(manifest.json().targets[0]).toMatchObject({
        documentType,
        documentSpecification: { contentUrl: specificationUrl },
      });
      const authoringGuide = await database.prisma.document.findUniqueOrThrow({
        where: { id: database.DOCUMENT_AUTHORING_GUIDE_ID },
      });
      expect(opened.authoringGuide).toEqual({
        docGuid: authoringGuide.id,
        name: authoringGuide.title,
        revision: authoringGuide.currentRevisionNumber,
        contentSha256: authoringGuide.contentSha256,
        contentUrl: `http://localhost:3000/drafts/${draft.id}/sources/${authoringGuide.id}.md?version=${authoringGuide.currentRevisionNumber}`,
      });
      expect(manifest.json().authoringGuide).toEqual(opened.authoringGuide);
      const guideUrl = new URL(opened.authoringGuide.contentUrl);
      const guideSource = await app.inject({
        method: "GET",
        url: guideUrl.pathname + guideUrl.search,
        headers,
      });
      expect(guideSource.statusCode, guideSource.body).toBe(200);
      expect(guideSource.body).toBe(authoringGuide.contentMyst);
      expect(guideSource.headers.etag).toBe(
        `"sha256-${authoringGuide.contentSha256}"`,
      );
      const unauthorizedGuide = await app.inject({
        method: "GET",
        url: guideUrl.pathname + guideUrl.search,
      });
      expect(unauthorizedGuide.statusCode).toBe(401);
      // Both transports deliver the same version and body for this draft.
      const archive = await app.inject({
        method: "GET",
        url: `/api/v1/editorial-drafts/${draft.id}/ai-context`,
      });
      expect(archive.statusCode, archive.body).toBe(200);
      const archiveFiles = unzipSync(archive.rawPayload);
      const archiveMetadata = JSON.parse(
        Buffer.from(archiveFiles["ai-context.json"]!).toString(),
      );
      expect(archiveMetadata.authoringGuide).toMatchObject({
        docGuid: opened.authoringGuide.docGuid,
        revision: opened.authoringGuide.revision,
        contentSha256: opened.authoringGuide.contentSha256,
      });
      expect(
        Buffer.from(
          archiveFiles[archiveMetadata.authoringGuide.file]!,
        ).toString(),
      ).toBe(guideSource.body);
      const sourcePath = `/drafts/${draft.id}/sources/${database.DOCUMENT_TYPE_GUIDE_IDS[documentType]}.md`;
      const source = await app.inject({
        method: "GET",
        url: sourcePath,
        headers,
      });
      expect(source.statusCode, source.body).toBe(200);
      expect(source.headers["content-type"]).toContain("text/markdown");
      expect(source.body).toBe(specification.contentMyst);
      const withoutBearer = await app.inject({
        method: "GET",
        url: sourcePath,
      });
      expect(withoutBearer.statusCode).toBe(401);
      const unrelated = await app.inject({
        method: "GET",
        url: `/drafts/${draft.id}/sources/${database.DOCUMENT_TYPE_GUIDE_IDS.protocol}.md`,
        headers,
      });
      expect(unrelated.statusCode).toBe(404);
    },
  );

  it("stages raw files and commits a conflicted multi-plane Draft", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      headers: { "x-nucb-user": "demoauthor" },
      payload: {
        slug: `draft-protocol-${randomUUID()}`,
        documentType: "component",
        contentMyst: "# Draft protocol document\n\nOriginal text.\n",
      },
    });
    expect(created.statusCode).toBe(201);
    const documentId = created.json().id as string;
    documentIds.push(documentId);
    const base = await database.prisma.document.findUniqueOrThrow({
      where: { id: documentId },
    });
    const clientId = `https://claude.example/${randomUUID()}`;
    mcpClientIds.push(clientId);
    await database.prisma.mcpOAuthClient.create({
      data: { id: clientId, name: "Claude Code", redirectUris: [] },
    });
    const scopes = ["drafts:read", "proposals:create"];
    const grant = await database.prisma.mcpClientGrant.create({
      data: {
        userId: testUsers.demoauthor.id,
        clientId,
        clientName: "Claude Code",
        scopes,
        resource: "http://localhost:3000/mcp",
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    mcpGrantIds.push(grant.id);
    const draft = await database.prisma.draft.create({
      data: {
        id: database.draftGuid(),
        instructions: "Revise the text and add a graph.",
        permittedContext: [documentId],
        assignedTo: testUsers.demoauthor.id,
        createdBy: testUsers.demoauthor.id,
        expiresAt: new Date(Date.now() + 60_000),
        targets: {
          create: {
            operation: "update",
            docGuid: documentId,
            baseVersion: 1,
            baseSha256: base.contentSha256,
          },
        },
      },
    });
    const principal = {
      userId: testUsers.demoauthor.id,
      displayName: "demoauthor",
      channel: "mcp" as const,
      scopes: new Set(scopes),
      clientGrantId: grant.id,
      clientName: "Claude Code",
    };
    const browserPrincipal = {
      userId: testUsers.demoauthor.id,
      displayName: "demoauthor",
      channel: "web" as const,
      scopes: new Set<string>(),
    };

    const opened = await protocolService.draftOpen(principal, draft.id);
    expect(opened).toMatchObject({
      draftGuid: draft.id,
      status: "in_progress",
      permittedContext: [documentId],
    });
    expect(JSON.stringify(opened)).not.toContain("Original text");
    expect(JSON.stringify(opened)).not.toContain(base.contentSha256);
    if (!("bearer" in opened)) throw new Error("Draft did not open");
    const specification = await database.prisma.document.findUniqueOrThrow({
      where: { id: database.DOCUMENT_TYPE_GUIDE_IDS.component },
    });
    expect(opened.targets[0]).toMatchObject({
      docGuid: documentId,
      documentType: "component",
      documentSpecification: {
        docGuid: database.DOCUMENT_TYPE_GUIDE_IDS.component,
        name: specification.title,
        contentUrl: `http://localhost:3000/drafts/${draft.id}/sources/${database.DOCUMENT_TYPE_GUIDE_IDS.component}.md`,
      },
      baseVersion: 1,
      contentUrl: `http://localhost:3000/drafts/${draft.id}/sources/${documentId}.md`,
      candidateUploadUrl: `http://localhost:3000/drafts/${draft.id}/documents/${documentId}.md`,
    });
    expect(opened.assetUploadUrl).toBe(
      `http://localhost:3000/drafts/${draft.id}/assets`,
    );
    expect(opened.nextActions[0]).toContain(
      "ordinary HTTP endpoints, not MCP tool parameters",
    );
    expect(opened.nextActions[0]).toContain("Bash with curl");
    expect(opened.nextActions[0]).toContain("Authorization: Bearer");
    expect(opened.nextActions[1]).toContain("HTTP GET using local curl");
    expect(opened.nextActions[2]).toContain("multipart/form-data");
    expect(opened.nextActions[3]).toContain(
      'Content-Type to "text/markdown; charset=utf-8"',
    );
    expect(opened.nextActions.at(-1)).toContain(`{"draftGuid":"${draft.id}"}`);
    expect(opened.nextActions.at(-1)).toContain("draft_submit_change");
    expect(opened.nextActions.at(-1)).toContain("publish or propose");
    expect(opened.targets[0]).toMatchObject({ acceptAction: "publish" });
    const headers = { authorization: `Bearer ${opened.bearer}` };
    const manifest = await app.inject({
      method: "GET",
      url: `/drafts/${draft.id}`,
      headers,
    });
    expect(manifest.statusCode, manifest.body).toBe(200);
    expect(manifest.json()).toMatchObject({
      draftGuid: draft.id,
      permittedContext: [documentId],
      targets: [
        {
          documentType: "component",
          documentSpecification: {
            docGuid: database.DOCUMENT_TYPE_GUIDE_IDS.component,
            contentUrl: `http://localhost:3000/drafts/${draft.id}/sources/${database.DOCUMENT_TYPE_GUIDE_IDS.component}.md`,
          },
        },
      ],
      candidates: [],
      missingTargets: [
        {
          docGuid: documentId,
          candidateUploadUrl: `http://localhost:3000/drafts/${draft.id}/documents/${documentId}.md`,
        },
      ],
    });
    const source = await app.inject({
      method: "GET",
      url: `/drafts/${draft.id}/sources/${documentId}.md`,
      headers,
    });
    expect(source.statusCode, source.body).toBe(200);
    expect(source.headers["content-type"]).toContain("text/markdown");
    expect(source.body).toContain("Original text.");
    await expect(
      protocolService.draftSubmitChange(principal, draft.id),
    ).rejects.toMatchObject({
      code: "DRAFT_CANDIDATE_MISSING",
      retryable: true,
      missingTargets: [
        {
          docGuid: documentId,
          candidateUploadUrl: `http://localhost:3000/drafts/${draft.id}/documents/${documentId}.md`,
        },
      ],
    });
    expect(
      (
        await database.prisma.draft.findUniqueOrThrow({
          where: { id: draft.id },
        })
      ).status,
    ).toBe("in_progress");

    const undeclaredUpload = await app.inject({
      method: "PUT",
      url: `/drafts/${draft.id}/documents/${database.documentGuid()}.md`,
      headers: { ...headers, "content-type": "text/markdown" },
      payload: "# Not allowed\n",
    });
    expect(undeclaredUpload.statusCode).toBe(404);
    expect(undeclaredUpload.json().code).toBe("DOCUMENT_TARGET_NOT_ALLOWED");

    const missingAssetPath = `./assets/${database.assetGuid()}_AAAAAAAAAAAA.png`;
    const missingAssetCandidate = await app.inject({
      method: "PUT",
      url: `/drafts/${draft.id}/documents/${documentId}.md`,
      headers: { ...headers, "content-type": "text/markdown" },
      payload: `# Draft protocol document\n\n![Missing](${missingAssetPath})\n`,
    });
    expect(missingAssetCandidate.statusCode, missingAssetCandidate.body).toBe(
      200,
    );
    await expect(
      protocolService.draftSubmitChange(principal, draft.id),
    ).rejects.toMatchObject({
      code: "ASSET_REFERENCE_MISSING",
      retryable: true,
      missingAssetReference: missingAssetPath,
      assetUploadUrl: `http://localhost:3000/drafts/${draft.id}/assets`,
    });
    expect(
      await database.prisma.documentChangeProposal.count({
        where: { draftId: draft.id },
      }),
    ).toBe(0);

    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    const boundary = `nucb-${randomUUID()}`;
    const originalAssetFilename = "My weird chart (FINAL!) 4.PNG";
    const assetPayload = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${originalAssetFilename}"\r\nContent-Type: image/png\r\n\r\n`,
      ),
      png,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const assetUpload = await app.inject({
      method: "POST",
      url: `/drafts/${draft.id}/assets`,
      headers: {
        ...headers,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: assetPayload,
    });
    expect(assetUpload.statusCode, assetUpload.body).toBe(201);
    const asset = assetUpload.json();
    expect(asset).toMatchObject({
      uploaded: true,
      originalFilename: originalAssetFilename,
      mediaType: "image/png",
      width: 1,
      height: 1,
    });
    expect(asset).not.toHaveProperty("name");
    expect(asset).not.toHaveProperty("sha256");
    expect(asset).not.toHaveProperty("sourcePath");
    const storedAsset = await database.prisma.asset.findFirstOrThrow({
      where: {
        protocolDraftId: draft.id,
        sourceAliases: { has: originalAssetFilename },
      },
    });
    assetIds.push(storedAsset.id);
    expect(storedAsset.canonicalName).toMatch(
      /^asset_[A-Z1-9]{10}_[A-Z2-7]{12}\.png$/,
    );
    const retriedAssetUpload = await app.inject({
      method: "POST",
      url: `/drafts/${draft.id}/assets`,
      headers: {
        ...headers,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: assetPayload,
    });
    expect(retriedAssetUpload.statusCode, retriedAssetUpload.body).toBe(201);
    expect(retriedAssetUpload.json()).toEqual(asset);
    const assetManifest = await app.inject({
      method: "GET",
      url: `/drafts/${draft.id}`,
      headers,
    });
    expect(assetManifest.statusCode, assetManifest.body).toBe(200);
    expect(assetManifest.json().assets).toEqual([
      expect.objectContaining({
        uploaded: true,
        originalFilenames: [originalAssetFilename],
        mediaType: "image/png",
      }),
    ]);
    expect(assetManifest.body).not.toContain(storedAsset.canonicalName!);
    expect(assetManifest.body).not.toContain(storedAsset.sha256!);

    const originalAssetReference =
      "./assets/My%20weird%20chart%20%28FINAL%21%29%204.PNG";
    const contentMyst = `# Draft protocol document\n\nAgent text.\n\n![Graph](${originalAssetReference})\n`;
    const staged = await app.inject({
      method: "PUT",
      url: `/drafts/${draft.id}/documents/${documentId}.md`,
      headers: {
        ...headers,
        "content-type": "text/markdown",
        "if-match": missingAssetCandidate.headers.etag,
      },
      payload: contentMyst,
    });
    expect(staged.statusCode, staged.body).toBe(200);
    const submitted = await protocolService.draftSubmitChange(
      principal,
      draft.id,
    );
    expect(submitted).toMatchObject({
      status: "submitted",
      previewUrl: expect.stringContaining(
        `/editorial-drafts/${draft.id}/preview`,
      ),
      tellTheUser: expect.stringContaining("publish it"),
      warnings: [],
      targets: [{ docGuid: documentId, acceptAction: "publish" }],
    });
    const currentCandidate = await app.inject({
      method: "GET",
      url: `/drafts/${draft.id}/documents/${documentId}.md`,
      headers,
    });
    expect(currentCandidate.statusCode, currentCandidate.body).toBe(200);
    expect(currentCandidate.body).toContain(
      `![Graph](./assets/${storedAsset.canonicalName})`,
    );

    // The requester edits the submitted draft in the browser.
    const requesterEdit = await protocolService.saveBrowserDraftDocument(
      browserPrincipal,
      {
        draftGuid: draft.id,
        docGuid: documentId,
        contentMyst: currentCandidate.body.replace(
          "Agent text.",
          "Agent text, tightened by the requester.",
        ),
        revision: Number(currentCandidate.headers["x-draft-document-revision"]),
      },
    );
    // The agent's upload based on the older version is refused with a merge plan.
    const staleUpload = await app.inject({
      method: "PUT",
      url: `/drafts/${draft.id}/documents/${documentId}.md`,
      headers: {
        ...headers,
        "content-type": "text/markdown",
        "if-match": currentCandidate.headers.etag,
      },
      payload: currentCandidate.body.replace("Agent text.", "Overwrite."),
    });
    expect(staleUpload.statusCode, staleUpload.body).toBe(412);
    const baseRevision = Number(
      currentCandidate.headers["x-draft-document-revision"],
    );
    expect(staleUpload.json()).toMatchObject({
      code: "DRAFT_ADVANCED",
      lastEditor: "user",
      currentRevision: requesterEdit.revision,
      baseRevision,
      currentEtag: requesterEdit.etag,
      baseSourceUrl: `http://localhost:3000/drafts/${draft.id}/documents/${documentId}.md?version=${baseRevision}`,
    });
    expect(staleUpload.json().detail).toContain(
      `You based this upload on version ${baseRevision}, but the requester saved version ${requesterEdit.revision}`,
    );
    const olderVersion = await app.inject({
      method: "GET",
      url: `/drafts/${draft.id}/documents/${documentId}.md?version=${baseRevision}`,
      headers,
    });
    expect(olderVersion.statusCode, olderVersion.body).toBe(200);
    expect(olderVersion.body).toBe(currentCandidate.body);
    const requesterVersion = await app.inject({
      method: "GET",
      url: `/drafts/${draft.id}/documents/${documentId}.md`,
      headers,
    });
    expect(requesterVersion.body).toContain("tightened by the requester");

    const revised = await app.inject({
      method: "PUT",
      url: `/drafts/${draft.id}/documents/${documentId}.md`,
      headers: {
        ...headers,
        "content-type": "text/markdown",
        "if-match": requesterVersion.headers.etag,
      },
      payload: requesterVersion.body.replace(
        "tightened by the requester.",
        "tightened by the requester. After feedback.",
      ),
    });
    expect(revised.statusCode, revised.body).toBe(200);
    const revising = await protocolService.browserDraftPreview(
      browserPrincipal,
      draft.id,
    );
    expect(revising.agentRevising).toBe(true);
    expect(revising.acceptAction).toBe("publish");
    await expect(
      protocolService.acceptDraft(browserPrincipal, {
        draftGuid: draft.id,
        workspaceRevision: revising.workspaceRevision - 1,
      }),
    ).rejects.toMatchObject({ code: "DRAFT_ADVANCED" });

    // The owner publishes an overlapping change while the draft is open.
    const concurrentEdit = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${documentId}`,
      headers: { "x-nucb-user": "demoauthor" },
      payload: {
        baseRevision: 1,
        contentMyst: "# Draft protocol document\n\nHuman text.\n",
      },
    });
    expect(concurrentEdit.statusCode, concurrentEdit.body).toBe(200);
    await expect(
      protocolService.draftSubmitChange(principal, draft.id),
    ).rejects.toMatchObject({
      code: "PUBLISHED_VERSION_CONFLICT",
      publishedVersion: 2,
      baseRevision: 1,
    });

    // The agent merges the new published version and says which one it used.
    const merged = await app.inject({
      method: "PUT",
      url: `/drafts/${draft.id}/documents/${documentId}.md`,
      headers: {
        ...headers,
        "content-type": "text/markdown",
        "if-match": revised.headers.etag,
        "x-published-base-version": "2",
      },
      payload: `# Draft protocol document\n\nHuman text.\n\nAgent text, tightened by the requester. After feedback.\n\n![Graph](./assets/${storedAsset.canonicalName})\n`,
    });
    expect(merged.statusCode, merged.body).toBe(200);
    const resubmitted = await protocolService.draftSubmitChange(
      principal,
      draft.id,
    );
    const ready = await protocolService.browserDraftPreview(
      browserPrincipal,
      draft.id,
    );
    expect(ready.agentRevising).toBe(false);
    const completed = await protocolService.acceptDraft(browserPrincipal, {
      draftGuid: draft.id,
      workspaceRevision: resubmitted.submittedRevision,
    });
    expect(completed).toMatchObject({
      draftGuid: draft.id,
      status: "committed",
      proposals: [
        {
          docGuid: documentId,
          status: "accepted",
          autoAccepted: true,
          autoAcceptError: null,
        },
      ],
    });
    const proposal =
      await database.prisma.documentChangeProposal.findUniqueOrThrow({
        where: { id: completed.proposals[0]!.proposalId },
        include: { assetReferences: true },
      });
    expect(proposal.baseRevisionNumber).toBe(2);
    expect(proposal.candidateContentMyst).toContain(
      `![Graph](./assets/${storedAsset.canonicalName})`,
    );
    expect(proposal.candidateContentMyst).not.toContain(originalAssetFilename);
    expect(proposal.proposedContentSha256).toBe(
      createHash("sha256").update(proposal.candidateContentMyst!).digest("hex"),
    );
    expect(
      await database.prisma.document.findUniqueOrThrow({
        where: { id: documentId },
        select: { currentRevisionNumber: true, contentMyst: true },
      }),
    ).toMatchObject({
      currentRevisionNumber: 3,
      contentMyst: expect.stringContaining("Human text."),
    });

    const reopened = await protocolService.draftOpen(principal, draft.id);
    expect(reopened).toMatchObject({
      draftGuid: draft.id,
      status: "committed",
      proposals: [{ docGuid: documentId }],
    });
    expect(reopened).not.toHaveProperty("bearer");
    await expect(
      protocolService.draftSubmitChange(principal, draft.id),
    ).rejects.toMatchObject({ code: "DRAFT_NOT_WRITABLE" });

    const closedBearer = await app.inject({
      method: "GET",
      url: `/drafts/${draft.id}`,
      headers,
    });
    expect(closedBearer.statusCode).toBe(409);
    expect(closedBearer.json().code).toBe("DRAFT_NOT_WRITABLE");
  });

  it("pins and commits a browser Proposal edit without client hashes", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      headers: { "x-nucb-user": "demoauthor" },
      payload: {
        slug: `draft-protocol-${randomUUID()}`,
        documentType: "component",
        contentMyst: "# Draft protocol\n\nOriginal.\n",
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const documentId = created.json().id as string;
    documentIds.push(documentId);
    await makePublic(documentId);

    const draftResponse = await app.inject({
      method: "POST",
      url: "/proposal-edits",
      headers: { "x-nucb-user": "demoreviewer" },
      payload: { operation: "update", docGuid: documentId },
    });
    expect(draftResponse.statusCode, draftResponse.body).toBe(201);
    expect(draftResponse.json()).toMatchObject({
      operation: "update",
      docGuid: documentId,
      baseVersion: 1,
    });
    expect(draftResponse.body).not.toContain("sha256");
    const editGuid = draftResponse.json().editGuid as string;

    const staged = await app.inject({
      method: "PUT",
      url: `/proposal-edits/${editGuid}/document.md`,
      headers: {
        "x-nucb-user": "demoreviewer",
        "content-type": "text/markdown",
      },
      payload: "# Draft protocol\n\nProposed.\n",
    });
    expect(staged.statusCode, staged.body).toBe(200);
    expect(staged.json()).toMatchObject({
      editGuid,
      docGuid: documentId,
      staged: true,
    });
    expect(staged.body).not.toContain("sha256");

    const commit = () =>
      app.inject({
        method: "POST",
        url: `/proposal-edits/${editGuid}/commit`,
        headers: { "x-nucb-user": "demoreviewer" },
      });
    const committed = await commit();
    expect(committed.statusCode, committed.body).toBe(200);
    expect(committed.json()).toMatchObject({
      editGuid,
      status: "committed",
      proposal: { docGuid: documentId },
    });
    const retried = await commit();
    expect(retried.statusCode, retried.body).toBe(200);
    expect(retried.json()).toEqual(committed.json());
  });

  it("creates revisions, merges stale edits, and restores without mutating history", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      payload: {
        slug,
        documentType: "component",
        contentMyst: "# Version one",
      },
      headers: { "x-nucb-user": "demoreviewer" },
    });
    expect(created.statusCode).toBe(201);
    const documentId = created.json().id as string;
    documentIds.push(documentId);
    await makePublic(documentId);

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      payload: {
        slug,
        documentType: "component",
        contentMyst: "# Copy",
      },
      headers: { "x-nucb-user": "demoreviewer" },
    });
    expect(duplicate.statusCode).toBe(201);
    expect(duplicate.json().slug).toBe(`${slug}-2`);
    documentIds.push(duplicate.json().id as string);

    const saved = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${documentId}`,
      headers: { "x-nucb-user": "demoreviewer" },
      payload: {
        contentMyst: "# Version two",
        baseRevision: 1,
      },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({
      currentVersion: 2,
      contentMyst: "# Version two",
    });

    const stale = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${documentId}`,
      headers: { "x-nucb-user": "demoreviewer" },
      payload: {
        contentMyst: "# Stale write",
        baseRevision: 1,
      },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({
      code: "MERGE_CONFLICT",
      currentRevision: 2,
    });
    expect(stale.json().autoMergedContentMyst).toContain(
      "<<<<<<< theirs\n# Version two\n=======\n# Stale write\n>>>>>>> yours",
    );

    const unresolved = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${documentId}`,
      headers: { "x-nucb-user": "demoreviewer" },
      payload: {
        contentMyst: stale.json().autoMergedContentMyst,
        baseRevision: 2,
      },
    });
    expect(unresolved.statusCode).toBe(409);
    expect(unresolved.json().code).toBe("UNRESOLVED_MERGE_CONFLICT");

    const restored = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${documentId}/restore`,
      headers: { "x-nucb-user": "demoreviewer" },
      payload: { revision: 1, baseRevision: 2 },
    });
    expect(restored.statusCode).toBe(200);
    expect(restored.json()).toMatchObject({
      currentVersion: 3,
      contentMyst: "# Version one",
    });

    const history = await app.inject({
      method: "GET",
      url: `/api/v1/documents/${documentId}/revisions`,
    });
    expect(history.json().items).toHaveLength(3);
  });

  it("withdraws active editorial work when deleting its document", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      payload: {
        slug: `deletion-${randomUUID()}`,
        documentType: "component",
        contentMyst: "# Temporary document",
      },
    });
    expect(created.statusCode).toBe(201);
    const documentId = created.json().id as string;
    documentIds.push(documentId);

    const guide = await database.prisma.editorialGuide.create({
      data: {
        title: "Temporary editorial guide",
        createdBy: testUsers.demoauthor.id,
      },
    });
    editorialGuideIds.push(guide.id);
    const draft = await database.prisma.editorialDraft.create({
      data: {
        id: database.draftGuid(),
        subject: "Temporary editorial draft",
        instructions: "This draft will be withdrawn.",
        documentId,
        guideId: guide.id,
        guideVersion: 1,
        assignedTo: testUsers.demoauthor.id,
        createdBy: testUsers.demoauthor.id,
        links: {
          create: {
            tokenHash: randomUUID(),
            expiresAt: new Date(Date.now() + 60_000),
          },
        },
      },
      include: { links: true },
    });

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/documents/${documentId}`,
    });
    expect(deleted.statusCode).toBe(204);

    const withdrawnDraft =
      await database.prisma.editorialDraft.findUniqueOrThrow({
        where: { id: draft.id },
        include: { links: true },
      });
    expect(withdrawnDraft.status).toBe("withdrawn");
    expect(withdrawnDraft.links[0]?.invalidatedAt).toBeTruthy();
  });

  it("compares every pair after adding three lines and deleting the second", async () => {
    const contents = [
      "# Pairwise comparison document\nthis is line 1",
      "# Pairwise comparison document\nthis is line 1\nThis is line 2",
      "# Pairwise comparison document\nthis is line 1\nThis is line 2\nThis is line 3",
      "# Pairwise comparison document\nthis is line 1\nThis is line 3",
    ];
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      payload: {
        slug: `pairwise-${randomUUID()}`,
        documentType: "component",
        contentMyst: contents[0],
      },
    });
    expect(created.statusCode).toBe(201);
    const documentId = created.json().id as string;
    documentIds.push(documentId);

    for (let index = 1; index < contents.length; index++) {
      const saved = await app.inject({
        method: "PATCH",
        url: `/api/v1/documents/${documentId}`,
        payload: {
          contentMyst: contents[index],
          baseRevision: index,
        },
      });
      expect(saved.statusCode).toBe(200);
    }

    const expectedChanges = new Map([
      ["1-2", ["addition:This is line 2:null:3"]],
      [
        "1-3",
        ["addition:This is line 2:null:3", "addition:This is line 3:null:4"],
      ],
      ["1-4", ["addition:This is line 3:null:3"]],
      ["2-3", ["addition:This is line 3:null:4"]],
      [
        "2-4",
        ["deletion:This is line 2:3:null", "addition:This is line 3:null:3"],
      ],
      ["3-4", ["deletion:This is line 2:3:null"]],
    ]);

    for (const [pair, expected] of expectedChanges) {
      const [from, to] = pair.split("-").map(Number);
      const compared = await app.inject({
        method: "GET",
        url: `/api/v1/documents/${documentId}/compare?from=${from}&to=${to}`,
      });
      expect(compared.statusCode).toBe(200);
      const changes = (compared.json().lines as Array<Record<string, unknown>>)
        .filter((line) => line.kind !== "context")
        .map(
          (line) =>
            `${line.kind}:${String(line.value).replace(/\n$/, "")}:${line.oldLine}:${line.newLine}`,
        );
      expect(changes, `comparison ${pair}`).toEqual(expected);
    }
  });

  it("creates, autosaves, and publishes a proposal as one attributed revision", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      headers: { "x-nucb-user": "demoreviewer" },
      payload: {
        slug: `proposal-${randomUUID()}`,
        documentType: "component",
        contentMyst: "# Protocol\n\none\ntwo\n",
      },
    });
    expect(created.statusCode).toBe(201);
    const documentId = created.json().id as string;
    documentIds.push(documentId);
    await makePublic(documentId);

    const proposed = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${documentId}/proposals`,
      headers: { "x-nucb-user": "demoauthor" },
      payload: {
        baseRevision: 1,
        contentMyst: "# Reviewed protocol\n\nONE\ntwo\nthree\n",
        summary: "Clarify the first step and add a third.",
      },
    });
    expect(proposed.statusCode).toBe(201);
    const proposalId = proposed.json().id as string;

    const unchangedHistory = await app.inject({
      method: "GET",
      url: `/api/v1/documents/${documentId}/revisions`,
    });
    expect(unchangedHistory.json().items).toHaveLength(1);

    const prepared = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${documentId}/proposals/${proposalId}/review`,
      headers: { "x-nucb-user": "demoreviewer" },
    });
    expect(prepared.statusCode).toBe(200);
    const review = prepared.json();
    expect(review.hunks.length).toBeGreaterThan(1);
    expect(
      review.hunks.every(
        (hunk: { disposition: string }) => hunk.disposition === "pending",
      ),
    ).toBe(true);

    const dispositions = Object.fromEntries(
      review.hunks.map((hunk: { id: string }) => [hunk.id, "accepted"]),
    );
    const autosaved = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${documentId}/proposals/${proposalId}/review`,
      headers: { "x-nucb-user": "demoreviewer" },
      payload: {
        reviewBaseRevision: review.reviewBaseRevision,
        contentMyst: "# Reviewed protocol\n\nONE\ntwo\nthree\n",
        dispositions,
        collisionResolutions: {},
        rowVersion: review.draftRowVersion,
      },
    });
    expect(autosaved.statusCode).toBe(200);

    const published = await app.inject({
      method: "POST",
      url: `/api/v1/documents/${documentId}/proposals/${proposalId}/publish`,
      headers: { "x-nucb-user": "demoreviewer" },
      payload: {
        proposalRowVersion: review.proposalRowVersion,
        draftRowVersion: autosaved.json().rowVersion,
      },
    });
    expect(published.statusCode).toBe(200);
    expect(published.json()).toMatchObject({
      status: "accepted",
      appliedRevision: 2,
    });

    const history = await app.inject({
      method: "GET",
      url: `/api/v1/documents/${documentId}/revisions`,
    });
    expect(history.json().items).toHaveLength(2);
    expect(history.json().items[0]).toMatchObject({
      revision: 2,
      proposal: { id: proposalId, proposedBy: "demoauthor" },
    });
  });
});
