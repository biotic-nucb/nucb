import { createHash } from "node:crypto";
import {
  mkdtemp,
  readFile,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileSystemAssetStore } from "./store.js";
import { copyAssetLocally } from "./sync-local.js";

const bytes = Buffer.from("production image bytes");
const sha256 = createHash("sha256").update(bytes).digest("hex");
const object = {
  key: `assets/asset_Q7M4W8K2XP/original/${sha256}`,
  contentType: "image/png",
  sha256,
  byteSize: bytes.length,
};
const source = () => ({
  get: vi.fn().mockResolvedValue({ ...object, bytes }),
});
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "nucb-asset-sync-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("production asset copy", () => {
  it.each(["original", "preview"])(
    "creates a readable local %s with a metadata sidecar",
    async (variant) => {
      const selected = {
        ...object,
        key: object.key.replace("original", variant),
        contentType: variant === "preview" ? "image/webp" : "image/png",
      };
      await expect(copyAssetLocally(selected, source(), root)).resolves.toBe(
        "copied",
      );
      const stored = await new FileSystemAssetStore(root).get(selected.key);
      expect(stored).toMatchObject({
        contentType: selected.contentType,
        sha256,
        byteSize: bytes.length,
      });
      expect(stored.bytes).toEqual(bytes);
      expect((await stat(join(root, selected.key))).mode & 0o777).toBe(0o600);
    },
  );

  it("skips verified existing files without downloading them again", async () => {
    await copyAssetLocally(object, source(), root);
    const remote = source();
    await expect(copyAssetLocally(object, remote, root)).resolves.toBe(
      "existing",
    );
    expect(remote.get).not.toHaveBeenCalled();
  });

  it("repairs files downloaded without their required metadata sidecars", async () => {
    await copyAssetLocally(object, source(), root);
    await unlink(join(root, `${object.key}.json`));
    await copyAssetLocally(object, source(), root);
    expect(await new FileSystemAssetStore(root).get(object.key)).toMatchObject({
      contentType: "image/png",
      sha256,
    });
  });

  it("repairs corrupt local bytes after verifying the production copy", async () => {
    await copyAssetLocally(object, source(), root);
    await writeFile(join(root, object.key), "corrupt local bytes");
    await expect(copyAssetLocally(object, source(), root)).resolves.toBe(
      "copied",
    );
    expect(await readFile(join(root, object.key))).toEqual(bytes);
  });

  it("rejects corrupt production bytes before replacing local files", async () => {
    await copyAssetLocally(object, source(), root);
    await unlink(join(root, `${object.key}.json`));
    const remote = source();
    remote.get.mockResolvedValue({ bytes: Buffer.from("incorrect") });
    await expect(copyAssetLocally(object, remote, root)).rejects.toThrow(
      "hash or size differs",
    );
    expect(await readFile(join(root, object.key))).toEqual(bytes);
  });

  it("rejects unsafe object keys before downloading or writing", async () => {
    const remote = source();
    await expect(
      copyAssetLocally({ ...object, key: "../../escaped" }, remote, root),
    ).rejects.toThrow("Invalid asset object key");
    expect(remote.get).not.toHaveBeenCalled();
  });
});
