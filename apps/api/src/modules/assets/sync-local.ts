import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { FileSystemAssetStore, type AssetStore } from "./store.js";

export type LocalAssetCopy = {
  key: string;
  contentType: string;
  sha256: string;
  byteSize: number;
};

const digest = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

export async function copyAssetLocally(
  object: LocalAssetCopy,
  source: Pick<AssetStore, "get">,
  root: string,
): Promise<"copied" | "existing"> {
  const local = new FileSystemAssetStore(root);
  // The filesystem adapter validates the complete object key, even when the
  // file does not exist. Do this before any network request or filesystem write.
  try {
    const existing = await local.get(object.key);
    if (
      existing.contentType === object.contentType &&
      existing.sha256 === object.sha256 &&
      existing.byteSize === object.byteSize &&
      digest(existing.bytes) === object.sha256
    )
      return "existing";
  } catch (error) {
    if ((error as { code?: string }).code !== "ASSET_NOT_FOUND") throw error;
  }

  const downloaded = await source.get(object.key);
  if (
    downloaded.bytes.byteLength !== object.byteSize ||
    digest(downloaded.bytes) !== object.sha256
  )
    throw new Error(
      `Asset hash or size differs from the database: ${object.key}`,
    );

  const path = resolve(root, object.key);
  const temporary = `${path}.${randomUUID()}.partial`;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(temporary, downloaded.bytes, { mode: 0o600, flag: "wx" });
    await writeFile(
      `${temporary}.json`,
      JSON.stringify({
        contentType: object.contentType,
        sha256: object.sha256,
      }),
      { mode: 0o600, flag: "wx" },
    );
    await rename(temporary, path);
    await rename(`${temporary}.json`, `${path}.json`);
  } finally {
    await rm(temporary, { force: true });
    await rm(`${temporary}.json`, { force: true });
  }
  return "copied";
}
