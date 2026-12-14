import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  contentHash,
  documentPatchCodec,
} from "./modules/documents/history.js";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  get: vi.fn(),
  disconnect: vi.fn(),
}));
vi.mock("@nucb/database", () => ({
  prisma: {
    document: { findMany: mocks.findMany },
    $disconnect: mocks.disconnect,
  },
}));
vi.mock("./modules/assets/store.js", () => ({
  assetStore: () => ({ get: mocks.get }),
}));
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function runExport() {
  const root = await mkdtemp(join(tmpdir(), "biotic-export-"));
  roots.push(root);
  const argv = process.argv;
  process.argv = ["node", "export.ts", root];
  vi.resetModules();
  try {
    await import("./export.js");
  } finally {
    process.argv = argv;
  }
  return root;
}
function fixture() {
  const id = "asset_Q7M4W8K2XP",
    name = `${id}_AEBAGBAFAYD2.png`;
  const bytes = Buffer.from("local asset bytes");
  const old = `# Title\n\n![Legacy](./assets/${id}/plot.png)`;
  const current = `# Title\n\n![Canonical][plot]\n\n[plot]: ./assets/${name}`;
  const asset = {
    id,
    canonicalName: name,
    status: "ready",
    objectKey: "key",
    sha256: contentHash(bytes.toString()),
    byteSize: bytes.length,
    safeFilename: "plot.png",
    creator: { displayName: "Author" },
    references: [],
  };
  const revision = (number: number, before: string, after: string) => ({
    revisionNumber: number,
    parentRevisionNumber: number > 1 ? number - 1 : null,
    createdBy: "author-id",
    createdAt: new Date("2026-10-27T12:00:00Z"),
    changeSummary: null as string | null,
    revertedToRevision: null as number | null,
    revertReason: null as string | null,
    patch: documentPatchCodec.createPatch(before, after),
    parentContentSha256: contentHash(before),
    contentSha256: contentHash(after),
  });
  const document = {
    slug: "specimen",
    documentType: "guide",
    contentMyst: current,
    currentRevisionNumber: 2,
    revisions: [revision(1, "", old), revision(2, old, current)],
    assetReferences: [
      { revisionNumber: 1, asset },
      { revisionNumber: 2, asset },
    ],
  };
  mocks.findMany.mockResolvedValue([document]);
  mocks.get.mockResolvedValue({ bytes, byteSize: bytes.length });
  return { bytes, old, current, asset, document, revision };
}
describe("Markdown recovery export", () => {
  it("exports complete structured revert provenance beside the restored source", async () => {
    const { document, revision, old, current } = fixture();
    document.contentMyst = old;
    document.currentRevisionNumber = 3;
    document.revisions.push({
      ...revision(3, current, old),
      createdBy: "reverting-owner",
      changeSummary: "Reverted to revision 1: Recover source",
      revertedToRevision: 1,
      revertReason: "Recover source",
    });
    const root = await runExport();
    expect(
      JSON.parse(
        await readFile(join(root, "document-versions/specimen/3.json"), "utf8"),
      ),
    ).toMatchObject({
      revision: 3,
      parentRevision: 2,
      createdBy: "reverting-owner",
      revertedToRevision: 1,
      revertReason: "Recover source",
      contentSha256: contentHash(old),
    });
    expect(
      await readFile(join(root, "document-versions/specimen/3.md"), "utf8"),
    ).toBe(old);
  });
  it("exports resolvable current/historical asset bytes and verifiable source/manifest hashes", async () => {
    const { bytes, old, current } = fixture();
    const root = await runExport();
    const manifest = JSON.parse(
      await readFile(join(root, "manifest.json"), "utf8"),
    );
    for (const file of manifest.files) {
      const data = await readFile(join(root, file.path));
      expect(contentHash(data.toString())).toBe(file.sha256);
      expect(data.byteLength).toBe(file.byteSize);
    }
    for (const [path, expected] of [
      ["documents/specimen/index.md", current],
      ["document-versions/specimen/1.md", old],
      ["document-versions/specimen/2.md", current],
    ]) {
      const source = await readFile(join(root, path!), "utf8");
      expect(source).toBe(expected);
      const destination = /\.\/assets\/[^\s)]+/.exec(source)![0];
      expect(await readFile(join(root, dirname(path!), destination))).toEqual(
        bytes,
      );
    }
    expect(manifest.documents[0].sha256).toBe(contentHash(current));
    const catalog = JSON.parse(
      await readFile(join(root, "viewers/catalog.json"), "utf8"),
    );
    expect(catalog.viewers[0].releases[0].id).toBe(1);
    expect(catalog.viewers[0].releases[0].documentation[0].content).toContain(
      "SeqViz installation 1",
    );
  });
  it("refuses asset bytes that fail the stored checksum", async () => {
    fixture();
    mocks.get.mockResolvedValue({ bytes: Buffer.from("corrupt"), byteSize: 7 });
    await expect(runExport()).rejects.toThrow(
      "failed its export integrity check",
    );
  });
});
