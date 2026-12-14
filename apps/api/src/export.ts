import { viewerCatalog } from "@nucb/viewers";
import { exportAssetPaths } from "./modules/assets/export-paths.js";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { prisma } from "@nucb/database";
import { assetStore } from "./modules/assets/store.js";
import {
  contentHash,
  documentPatchCodec,
  type StoredPatch,
} from "./modules/documents/history.js";

const root =
  process.argv.slice(2).find((argument) => argument !== "--") ?? "export";
const sum = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex");
const files: Array<{ path: string; sha256: string; byteSize: number }> = [];

async function output(path: string, value: Uint8Array | string) {
  const absolute = join(root, path);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, value);
  files.push({
    path: relative(root, absolute),
    sha256: sum(value),
    byteSize:
      typeof value === "string" ? Buffer.byteLength(value) : value.byteLength,
  });
}

await output("viewers/catalog.json", JSON.stringify(viewerCatalog, null, 2));

const documents = await prisma.document.findMany({
  where: { deletedAt: null },
  include: {
    revisions: { orderBy: { revisionNumber: "asc" } },
    assetReferences: {
      include: { asset: { include: { creator: true, references: true } } },
    },
  },
  orderBy: { slug: "asc" },
});

type ExportAsset =
  (typeof documents)[number]["assetReferences"][number]["asset"];
const exportedAssets = new Map<string, ExportAsset>();
const writtenAssetPaths = new Set<string>();
async function writeAsset(asset: ExportAsset, path: string) {
  if (writtenAssetPaths.has(path)) return;
  if (
    asset.status !== "ready" ||
    !asset.objectKey ||
    !asset.sha256 ||
    asset.byteSize == null
  )
    throw new Error(`Asset ${asset.id} is not ready for export`);
  const object = await assetStore().get(asset.objectKey);
  if (sum(object.bytes) !== asset.sha256 || object.byteSize !== asset.byteSize)
    throw new Error(`Asset ${asset.id} failed its export integrity check`);
  await output(path, object.bytes);
  writtenAssetPaths.add(path);
  exportedAssets.set(asset.id, asset);
}

for (const document of documents) {
  await output(
    join("documents", document.slug, "index.md"),
    document.contentMyst,
  );
  async function writeReferences(content: string, directory: string) {
    const paths = exportAssetPaths(content);
    const assets = new Map(
      document.assetReferences.map((reference) => [
        reference.asset.id,
        reference.asset,
      ]),
    );
    for (const reference of paths) {
      const asset = assets.get(reference.assetId);
      if (
        !asset ||
        (reference.assetName && reference.assetName !== asset.canonicalName)
      )
        throw new Error(
          `Missing exported asset ${reference.assetName ?? reference.assetId}`,
        );
      await writeAsset(asset, join(directory, reference.path));
    }
  }
  await writeReferences(document.contentMyst, join("documents", document.slug));

  let content = "";
  for (const revision of document.revisions) {
    if (sum(content) !== revision.parentContentSha256)
      throw new Error(
        `Revision ${revision.revisionNumber} has an invalid parent hash`,
      );
    content = documentPatchCodec.applyForward(
      content,
      revision.patch as unknown as StoredPatch,
    );
    if (contentHash(content) !== revision.contentSha256)
      throw new Error(
        `Revision ${revision.revisionNumber} has an invalid content hash`,
      );
    await output(
      join("document-versions", document.slug, `${revision.revisionNumber}.md`),
      content,
    );
    await output(
      join(
        "document-versions",
        document.slug,
        `${revision.revisionNumber}.json`,
      ),
      JSON.stringify(
        {
          revision: revision.revisionNumber,
          parentRevision: revision.parentRevisionNumber,
          createdBy: revision.createdBy,
          createdAt: revision.createdAt.toISOString(),
          changeSummary: revision.changeSummary,
          revertedToRevision: revision.revertedToRevision,
          revertReason: revision.revertReason,
          contentSha256: revision.contentSha256,
        },
        null,
        2,
      ),
    );
    await writeReferences(content, join("document-versions", document.slug));
  }
}

const assetLines = [...exportedAssets.values()]
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((asset) =>
    JSON.stringify({
      id: asset.id,
      mediaType: asset.mediaType,
      width: asset.width,
      height: asset.height,
      byteSize: asset.byteSize,
      sha256: asset.sha256,
      safeFilename: asset.safeFilename,
      originalFilename: asset.originalFilename,
      createdBy: asset.creator.displayName,
      createdVia: asset.createdVia,
      references: asset.references.map((reference) => ({
        documentId: reference.documentId,
        revisionNumber: reference.revisionNumber,
        proposalId: reference.proposalId,
        kind: reference.referenceKind,
      })),
    }),
  );
await output(
  "assets.jsonl",
  `${assetLines.join("\n")}${assetLines.length ? "\n" : ""}`,
);

await writeFile(
  join(root, "manifest.json"),
  JSON.stringify(
    {
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      applicationVersion: "0.1.0",
      documents: documents.map((document) => ({
        slug: document.slug,
        documentType: document.documentType,
        sha256: sum(document.contentMyst),
      })),
      files,
    },
    null,
    2,
  ),
);

await prisma.$disconnect();
