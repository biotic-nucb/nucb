import { resolve } from "node:path";
import { prisma } from "@nucb/database";
import { S3AssetStore } from "./modules/assets/store.js";
import { copyAssetLocally } from "./modules/assets/sync-local.js";

// Invoked by scripts/pull-prod-db.sh, from the same cwd and with the same
// ASSET_STORE_ROOT as the API. This command only reads S3 and the local database.
try {
  const bucket = process.argv[2];
  if (!bucket || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket))
    throw new Error("A production asset bucket is required");
  if (process.env.ASSET_S3_BUCKET)
    throw new Error("Unset ASSET_S3_BUCKET to use local asset files");
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.href !== "postgresql://nucb:nucb@127.0.0.1:5432/nucb?schema=public")
    throw new Error("Run this command through scripts/pull-prod-db.sh");

  const source = new S3AssetStore(bucket);
  const root = resolve(process.env.ASSET_STORE_ROOT ?? "_local/assets");
  console.log(`Copying production originals and previews into ${root}...`);
  let cursor: string | undefined;
  let copied = 0;
  let existing = 0;
  while (true) {
    const assets = await prisma.asset.findMany({
      where: { status: "ready" },
      orderBy: { id: "asc" },
      take: 100,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (!assets.length) break;
    for (const asset of assets) {
      const objects = [
        {
          key: asset.objectKey,
          contentType: asset.mediaType,
          sha256: asset.sha256,
          byteSize: asset.byteSize,
        },
        ...(asset.previewObjectKey
          ? [
              {
                key: asset.previewObjectKey,
                contentType: asset.previewMediaType,
                sha256: asset.previewSha256,
                byteSize: asset.previewByteSize,
              },
            ]
          : []),
      ];
      for (const object of objects) {
        if (
          !object.key ||
          !object.contentType ||
          !object.sha256 ||
          object.byteSize == null
        )
          throw new Error(`Asset ${asset.id} has incomplete storage metadata`);
        const result = await copyAssetLocally(
          {
            key: object.key,
            contentType: object.contentType,
            sha256: object.sha256,
            byteSize: object.byteSize,
          },
          source,
          root,
        );
        if (result === "copied") copied++;
        else existing++;
      }
    }
    cursor = assets[assets.length - 1]!.id;
    console.log(
      `Assets: ${copied} files copied, ${existing} already verified.`,
    );
  }
  console.log(
    `Asset sync complete: ${copied} copied, ${existing} already present.`,
  );
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
