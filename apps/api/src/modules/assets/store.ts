import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";

export type ObjectMetadata = { contentType: string; sha256: string };
export type StoredObjectMetadata = ObjectMetadata & { byteSize: number };
export type StoredObject = StoredObjectMetadata & { bytes: Uint8Array };
export type ByteRange = { start: number; end?: number };

export interface AssetStore {
  put(key: string, bytes: Uint8Array, metadata: ObjectMetadata): Promise<void>;
  get(key: string, range?: ByteRange): Promise<StoredObject>;
  head(key: string): Promise<StoredObjectMetadata | null>;
  delete(key: string): Promise<void>;
}

function assertKey(key: string) {
  if (
    !/^assets\/asset_[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}\/(?:original|preview)\/[a-f0-9]{64}$/.test(
      key,
    )
  )
    throw new Error("Invalid asset object key");
}

export class MemoryAssetStore implements AssetStore {
  private objects = new Map<string, StoredObject>();
  async put(key: string, bytes: Uint8Array, metadata: ObjectMetadata) {
    assertKey(key);
    const existing = this.objects.get(key);
    if (existing) {
      if (
        existing.sha256 !== metadata.sha256 ||
        existing.contentType !== metadata.contentType ||
        !Buffer.from(existing.bytes).equals(Buffer.from(bytes))
      )
        throw new Error("Immutable asset object collision");
      return;
    }
    this.objects.set(key, {
      ...metadata,
      byteSize: bytes.byteLength,
      bytes: Uint8Array.from(bytes),
    });
  }
  async get(key: string, range?: ByteRange) {
    const found = this.objects.get(key);
    if (!found)
      throw Object.assign(new Error("Asset object not found"), {
        code: "ASSET_NOT_FOUND",
      });
    const bytes = range
      ? found.bytes.slice(
          range.start,
          (range.end ?? found.bytes.length - 1) + 1,
        )
      : found.bytes;
    return {
      ...found,
      byteSize: bytes.byteLength,
      bytes: Uint8Array.from(bytes),
    };
  }
  async head(key: string) {
    const found = this.objects.get(key);
    return found
      ? {
          contentType: found.contentType,
          sha256: found.sha256,
          byteSize: found.byteSize,
        }
      : null;
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
}

export class FileSystemAssetStore implements AssetStore {
  constructor(
    private readonly root = resolve(process.cwd(), "_local/assets"),
  ) {}
  private path(key: string) {
    assertKey(key);
    const path = resolve(this.root, key);
    if (!path.startsWith(`${resolve(this.root)}${sep}`))
      throw new Error("Invalid asset object key");
    return path;
  }
  private metadataPath(key: string) {
    return `${this.path(key)}.json`;
  }
  async put(key: string, bytes: Uint8Array, metadata: ObjectMetadata) {
    const path = this.path(key);
    await mkdir(dirname(path), { recursive: true });
    try {
      await stat(path);
      const existing = await this.get(key);
      if (
        existing.sha256 !== metadata.sha256 ||
        existing.contentType !== metadata.contentType ||
        !Buffer.from(existing.bytes).equals(Buffer.from(bytes))
      )
        throw new Error("Immutable asset object collision");
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await writeFile(path, bytes, { flag: "wx" });
    await writeFile(this.metadataPath(key), JSON.stringify(metadata), {
      flag: "wx",
    }).catch(async (error) => {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    });
  }
  async get(key: string, range?: ByteRange) {
    try {
      const [bytes, raw, info] = await Promise.all([
        readFile(this.path(key)),
        readFile(this.metadataPath(key), "utf8"),
        stat(this.path(key)),
      ]);
      const selected = range
        ? bytes.subarray(range.start, (range.end ?? bytes.length - 1) + 1)
        : bytes;
      return {
        ...(JSON.parse(raw) as ObjectMetadata),
        byteSize: range ? selected.byteLength : info.size,
        bytes: selected,
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        throw Object.assign(new Error("Asset object not found"), {
          code: "ASSET_NOT_FOUND",
        });
      throw error;
    }
  }
  async head(key: string) {
    try {
      const object = await this.get(key);
      return {
        contentType: object.contentType,
        sha256: object.sha256,
        byteSize: object.byteSize,
      };
    } catch (error) {
      if ((error as { code?: string }).code === "ASSET_NOT_FOUND") return null;
      throw error;
    }
  }
  async delete(key: string) {
    await Promise.all([
      unlink(this.path(key)).catch(() => undefined),
      unlink(this.metadataPath(key)).catch(() => undefined),
    ]);
  }
}

export class S3AssetStore implements AssetStore {
  private client = new S3Client({
    region: process.env.AWS_REGION ?? "us-west-2",
  });
  constructor(private readonly bucket: string) {}
  async put(key: string, bytes: Uint8Array, metadata: ObjectMetadata) {
    assertKey(key);
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: bytes,
          ContentType: metadata.contentType,
          Metadata: { sha256: metadata.sha256 },
          ServerSideEncryption: "AES256",
          IfNoneMatch: "*",
        }),
      );
    } catch (error) {
      if (
        (error as { $metadata?: { httpStatusCode?: number } }).$metadata
          ?.httpStatusCode !== 412
      )
        throw error;
      const existing = await this.head(key);
      if (
        !existing ||
        existing.sha256 !== metadata.sha256 ||
        existing.contentType !== metadata.contentType ||
        existing.byteSize !== bytes.byteLength
      )
        throw new Error("Immutable asset object collision");
    }
  }
  async get(key: string, range?: ByteRange) {
    assertKey(key);
    try {
      const value = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Range: range ? `bytes=${range.start}-${range.end ?? ""}` : undefined,
        }),
      );
      const bytes = await value.Body!.transformToByteArray();
      return {
        bytes,
        contentType: value.ContentType ?? "application/octet-stream",
        sha256: value.Metadata?.sha256 ?? "",
        byteSize: Number(value.ContentLength ?? bytes.byteLength),
      };
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } })
        .$metadata?.httpStatusCode;
      if (status === 404)
        throw Object.assign(new Error("Asset object not found"), {
          code: "ASSET_NOT_FOUND",
        });
      throw error;
    }
  }
  async head(key: string) {
    assertKey(key);
    try {
      const value = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return {
        contentType: value.ContentType ?? "application/octet-stream",
        sha256: value.Metadata?.sha256 ?? "",
        byteSize: Number(value.ContentLength ?? 0),
      };
    } catch (error) {
      if (
        (error as { $metadata?: { httpStatusCode?: number } }).$metadata
          ?.httpStatusCode === 404
      )
        return null;
      throw error;
    }
  }
  async delete(key: string) {
    assertKey(key);
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }
}

let override: AssetStore | undefined;
export function setAssetStoreForTests(store?: AssetStore) {
  override = store;
}
export function assetStore(): AssetStore {
  if (override) return override;
  if (process.env.ASSET_S3_BUCKET)
    return new S3AssetStore(process.env.ASSET_S3_BUCKET);
  return new FileSystemAssetStore(process.env.ASSET_STORE_ROOT);
}
