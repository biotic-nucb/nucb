import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

dotenv.config({
  path: resolve(dirname(fileURLToPath(import.meta.url)), "../../../.env"),
  quiet: true,
});
const integration = describe.runIf(process.env.RUN_INTEGRATION === "1");

integration("MCP published-document discovery", () => {
  const prefix = `mcp-${randomUUID()}`;
  let database: typeof import("@nucb/database");
  let service: typeof import("../src/modules/mcp/documents.js");
  let userId = "";
  let draftId = "";
  let privateDocGuid = "";
  const ids: string[] = [];

  beforeAll(async () => {
    [database, service] = await Promise.all([
      import("@nucb/database"),
      import("../src/modules/mcp/documents.js"),
    ]);
    const { contentHash } = await import("../src/modules/documents/history.js");
    const user = await database.prisma.user.create({
      data: { displayName: prefix },
    });
    userId = user.id;
    ids.push(
      ...Array.from({ length: 4 }, () => database.documentGuid()).sort(),
    );
    const documents = [
      {
        title: `${prefix} PoPS`,
        documentType: "definition" as const,
        contentMyst: `# ${prefix} PoPS\n\n${"Context. ".repeat(70)}Polymerases per second. Literal %_\\ units.`,
        deletedAt: null,
      },
      {
        title: `${prefix} Polymerase`,
        documentType: "definition" as const,
        contentMyst: "# Polymerase\n\nPoPS reference.",
        deletedAt: null,
      },
      {
        title: `${prefix} Gemini`,
        documentType: "component" as const,
        contentMyst: "# Gemini\n\nPoPS input. Literal XX units.",
        deletedAt: null,
      },
      {
        title: `${prefix} Deleted PoPS`,
        documentType: "definition" as const,
        contentMyst: "# Deleted PoPS",
        deletedAt: new Date(),
      },
    ];
    await database.prisma.document.createMany({
      data: documents.map((document, index) => ({
        ...document,
        isPublic: true,
        id: ids[index]!,
        slug: `${prefix}-${index}`,
        createdBy: userId,
        currentRevisionNumber: 3,
        contentSha256: contentHash(document.contentMyst),
      })),
    });
    draftId = database.draftGuid();
    privateDocGuid = database.documentGuid();
    await database.prisma.draft.create({
      data: {
        id: draftId,
        instructions: "Private draft",
        assignedTo: userId,
        createdBy: userId,
      },
    });
    const privateContent = `# ${prefix} draftneedle\n\nUnpublished content.`;
    await database.prisma.draftDocumentTarget.create({
      data: {
        draftId,
        docGuid: privateDocGuid,
        operation: "create",
        documentType: "definition",
        candidate: {
          create: {
            draftId,
            contentMyst: privateContent,
            contentSha256: contentHash(privateContent),
          },
        },
      },
    });
    const proposedContent = `# ${prefix} proposalneedle\n\nProposed content.`;
    await database.prisma.documentChangeProposal.create({
      data: {
        id: database.proposalGuid(),
        documentId: ids[0]!,
        baseRevisionNumber: 3,
        baseContentSha256: contentHash(documents[0]!.contentMyst),
        proposedContentSha256: contentHash(proposedContent),
        patch: [],
        baseTitle: documents[0]!.title,
        proposedTitle: `${prefix} proposalneedle`,
        candidateContentMyst: proposedContent,
        hunkCount: 0,
        createdBy: userId,
      },
    });
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (draftId)
      await database.prisma.draft.deleteMany({ where: { id: draftId } });
    if (ids.length)
      await database.prisma.document.deleteMany({ where: { id: { in: ids } } });
    if (userId) await database.prisma.user.delete({ where: { id: userId } });
    await database.prisma.$disconnect();
  });

  it("finds definitions by abbreviation in titles and bodies with stable pagination", async () => {
    const first = await service.documentsSearch({
      query: `${prefix.toUpperCase()} pOpS`,
      documentType: "definition",
      limit: 1,
    });
    expect(first.items.map((item) => item.docGuid)).toEqual([ids[0]]);
    expect(first.nextCursor).toBe(ids[0]);
    expect(first.items[0]!.excerpt).toContain("PoPS");
    expect(first.items[0]!.excerpt.length).toBeLessThanOrEqual(322);
    expect(first.items[0]).not.toHaveProperty("contentMyst");
    const second = await service.documentsSearch({
      query: `${prefix} pops`,
      documentType: "definition",
      limit: 1,
      cursor: first.nextCursor!,
    });
    expect(second.items.map((item) => item.docGuid)).toEqual([ids[1]]);
    expect(second.nextCursor).toBeNull();
  });

  it("omits hidden type guides and the internal guide about style guides from discovery", async () => {
    for (const type of [
      "protocol",
      "component_summary",
      "guide",
      "document_spec",
    ] as const) {
      const id = database.DOCUMENT_TYPE_GUIDE_IDS[type];
      let cursor: string | undefined;
      do {
        const found = await service.documentsSearch({
          query: id,
          documentType: "document_spec",
          limit: 1,
          cursor,
        });
        expect(found.items.map((item) => item.docGuid)).not.toContain(id);
        cursor = found.nextCursor ?? undefined;
      } while (cursor);
    }
    for (const type of ["component", "definition"] as const) {
      const id = database.DOCUMENT_TYPE_GUIDE_IDS[type];
      const found = await service.documentsSearch({
        query: id,
        documentType: "document_spec",
      });
      expect(found.items.map((item) => item.docGuid)).toContain(id);
    }
  });

  it("matches ids and slugs literally and does not treat query characters as SQL wildcards", async () => {
    const literal = await service.documentsSearch({
      query: `${prefix} %_\\`,
    });
    expect(literal.items.map((item) => item.docGuid)).toEqual([ids[0]]);
    const byId = await service.documentsSearch({
      query: ids[2]!.toLowerCase(),
    });
    expect(byId.items.map((item) => item.docGuid)).toEqual([ids[2]]);
    const bySlug = await service.documentsSearch({
      query: `${prefix}-1`,
    });
    expect(bySlug.items.map((item) => item.docGuid)).toEqual([ids[1]]);
    const missing = await service.documentsSearch({
      query: `${prefix} absent`,
    });
    expect(missing).toEqual({ items: [], nextCursor: null });
  });

  it("excludes private draft and proposal content from published lookup", async () => {
    for (const query of [
      `${prefix} draftneedle`,
      `${prefix} proposalneedle`,
      privateDocGuid,
    ]) {
      expect(await service.documentsSearch({ query })).toEqual({
        items: [],
        nextCursor: null,
      });
    }
    await expect(service.documentRead(privateDocGuid)).rejects.toMatchObject({
      code: "DOCUMENT_NOT_FOUND",
    });
  });

  it("returns download metadata and serves the full Markdown separately over HTTP", async () => {
    vi.stubEnv("WEB_ORIGIN", "https://nucb.example/project/");
    vi.stubEnv("API_PUBLIC_URL", "https://api.nucb.example/api-prefix/");
    const document = await service.documentRead(ids[0]!);
    expect(document).toMatchObject({
      docGuid: ids[0],
      documentType: "definition",
      version: 3,
      url: `https://nucb.example/project/documents/${ids[0]}`,
      contentUrl: `https://api.nucb.example/api-prefix/documents/${ids[0]}.md`,
    });
    expect(document).not.toHaveProperty("contentMyst");
    const { buildApp } = await import("../src/app.js");
    const app = buildApp();
    try {
      const downloaded = await app.inject(`/documents/${ids[0]}.md`);
      expect(downloaded.statusCode).toBe(200);
      expect(downloaded.headers["content-type"]).toContain("text/markdown");
      expect(downloaded.body).toContain("Polymerases per second");
      expect(downloaded.body).toContain("Context. ".repeat(70));
    } finally {
      await app.close();
    }
    expect(document.updatedAt).toEqual(expect.any(String));
    await expect(service.documentRead(ids[3]!)).rejects.toMatchObject({
      code: "DOCUMENT_NOT_FOUND",
    });
  });

  it("omits an owner-only published document from discovery", async () => {
    const id = ids[0]!;
    await database.prisma.document.update({
      where: { id },
      data: { isPublic: false },
    });
    try {
      const results = await service.documentsSearch({ query: id });
      expect(results.items).toEqual([]);
      await expect(service.documentRead(id)).rejects.toMatchObject({
        code: "DOCUMENT_NOT_FOUND",
      });
    } finally {
      await database.prisma.document.update({
        where: { id },
        data: { isPublic: true },
      });
    }
  });

  it("detects corrupted source content rather than returning it", async () => {
    await database.prisma.document.update({
      where: { id: ids[2]! },
      data: { contentSha256: "invalid" },
    });
    await expect(service.documentRead(ids[2]!)).rejects.toMatchObject({
      code: "DOCUMENT_INTEGRITY_FAILURE",
    });
  });
});
