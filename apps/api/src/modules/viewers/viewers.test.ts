import { readFileSync } from "node:fs";
import Fastify from "fastify";
import { afterEach, describe, it, expect, vi } from "vitest";
import { prisma } from "@nucb/database";
import { viewerCatalog } from "@nucb/viewers";
import { contentHash, documentPatchCodec } from "../documents/history.js";
import { viewerRoutes } from "./routes.js";
import { describeViewer, validateContentViewers } from "./service.js";
import {
  parseAssetReferences,
  findLocalAssetReferences,
} from "../assets/references.js";
const asset = "./assets/asset_A7KRM3V9WX_ABCDEFGHIJ.fasta";
const doc = (ref = "seqviz@1", path = asset) =>
  `# T\n\n:::{viewer} ${ref}\n:alt: Sequence\n\n${JSON.stringify({ inputs: { sequence: path } })}\n:::`;
afterEach(() => vi.restoreAllMocks());
describe("viewer discovery and publication", () => {
  it("serves release schemas, public guides, and errors for unknown installations", async () => {
    const app = Fastify();
    app.register(viewerRoutes, { prefix: "/api/v1" });
    try {
      const listing = await app.inject("/api/v1/viewers");
      expect(listing.json().items[0].ref).toBe("seqviz@1");
      const detail = await app.inject("/api/v1/viewers/seqviz/1");
      expect(detail.json().optionsSchema.additionalProperties).toBe(false);
      const guide = await app.inject("/api/v1/viewers/seqviz/1/guide.md");
      expect(guide.headers["content-type"]).toContain("text/markdown");
      expect(guide.body).toContain("options.record");
      const html = await app.inject("/api/v1/viewers/seqviz/1/guide");
      expect(html.body).toContain("&gt;");
      expect((await app.inject("/api/v1/viewers/seqviz/999")).statusCode).toBe(
        404,
      );
      expect(describeViewer("seqviz", 1).revision).toBe(viewerCatalog.revision);
    } finally {
      await app.close();
    }
  });
  it("validates input content outside the MyST parser and returns source diagnostics", async () => {
    await expect(
      validateContentViewers(doc(), async () => Buffer.from("not FASTA")),
    ).rejects.toMatchObject({
      code: "VIEWER_INPUT_INVALID",
      diagnostics: [
        expect.objectContaining({
          range: expect.objectContaining({ start: { line: 3, column: 1 } }),
        }),
      ],
    });
    await expect(
      validateContentViewers(doc(), async () => Buffer.from(">one\nACTG")),
    ).resolves.toBeUndefined();
    await expect(
      validateContentViewers(doc(), async () => {
        throw new Error("unavailable");
      }),
    ).rejects.toMatchObject({ code: "VIEWER_INPUT_INVALID" });
  });
  it("includes escaped viewer input filenames in staging rewrites and retains canonical references", () => {
    const source = doc("seqviz@1", 'a "quoted" λ.fasta');
    const refs = findLocalAssetReferences(source);
    expect(refs).toHaveLength(1);
    expect(refs[0].sourcePath).toBe('a "quoted" λ.fasta');
    const rewritten =
      source.slice(0, refs[0].sourceStart) +
      asset +
      source.slice(refs[0].sourceEnd);
    expect(parseAssetReferences(rewritten)[0].assetName).toBe(
      asset.split("/").at(-1),
    );
  });
  it("counts current and historical references separately after a migration", async () => {
    const old = doc();
    const current = doc("seqviz@2");
    const revision = (n: number, before: string, after: string) => ({
      revisionNumber: n,
      parentContentSha256: contentHash(before),
      contentSha256: contentHash(after),
      patch: documentPatchCodec.createPatch(before, after),
    });
    const query = vi.spyOn(prisma.document, "findMany").mockResolvedValue([
      {
        id: "doc_W2CBT7ATX9",
        title: "Migrated",
        currentRevisionNumber: 2,
        contentMyst: current,
        revisions: [revision(1, "", old), revision(2, old, current)],
      },
    ] as never);
    const app = Fastify();
    app.register(viewerRoutes);
    try {
      const result = (await app.inject("/viewers/seqviz/1/usage")).json();
      expect(result.items[0]).toMatchObject({
        currentReferences: 0,
        historicalReferences: 1,
      });
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            deletedAt: null,
            currentRevisionNumber: { gte: 1 },
          }),
        }),
      );
    } finally {
      await app.close();
    }
  });
  it("validates GenBank feature imports and rejects settings whose ranges exceed the loaded sequence", async () => {
    const gb = readFileSync(
      new URL(
        "../../../../../viewers/test-fixtures/construct.gb",
        import.meta.url,
      ),
      "utf8",
    );
    const content = doc().replaceAll(".fasta", ".gb");
    await expect(
      validateContentViewers(content, async () => Buffer.from(gb)),
    ).resolves.toBeUndefined();
    const bad = content.replace(
      '"inputs":',
      '"options":{"annotations":[{"name":"Bad feature","start":999,"end":1000}]},"inputs":',
    );
    await expect(
      validateContentViewers(bad, async () => Buffer.from(gb)),
    ).rejects.toMatchObject({
      code: "VIEWER_INPUT_INVALID",
      diagnostics: [expect.objectContaining({ range: expect.any(Object) })],
    });
    const detail = describeViewer("seqviz", 1);
    expect(detail.inputs.sequence.formats).toContain("gb");
    expect(detail.optionsSchema.properties).toHaveProperty("annotations");
    expect(detail.optionsSchema.properties).toHaveProperty("enzymes");
  });
});
