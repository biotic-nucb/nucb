import { readableDocument } from "../documents/visibility.js";
import { validateContentViewers } from "../viewers/service.js";
import {
  assetFileExtension,
  assetMediaTypeForFilename,
  isPreviewableAsset,
} from "@nucb/contracts";
import { assertPublishable } from "@nucb/myst";
import { createHash, randomBytes } from "node:crypto";
import sharp from "sharp";
import sanitizeHtml from "sanitize-html";
import { assetGuid, prisma, type Prisma } from "@nucb/database";
import type { Principal } from "../../auth/principal.js";
import { fail } from "../../auth/principal.js";
import { ASSET_LIMITS, CANONICAL_ASSET_NAME_PATTERN } from "./constants.js";
import { assetStore } from "./store.js";
import { parseAssetReferences } from "./references.js";

type AssetTx = Pick<typeof prisma, "asset" | "assetReference">;
type AssetRow = Awaited<ReturnType<typeof prisma.asset.findUniqueOrThrow>>;

const digest = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function shortSha256(hex: string, length = 12) {
  const bytes = Buffer.from(hex, "hex");
  let bits = 0;
  let value = 0;
  let result = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5 && result.length < length) {
      result += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    if (result.length === length) break;
  }
  return result;
}

export function detectProtocolAssetMediaType(bytes: Uint8Array) {
  if (
    bytes.length >= 8 &&
    Buffer.from(bytes.subarray(0, 8)).equals(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    )
  )
    return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return "image/jpeg";
  if (
    Buffer.from(bytes.subarray(0, 4)).toString("ascii") === "RIFF" &&
    Buffer.from(bytes.subarray(8, 12)).toString("ascii") === "WEBP"
  )
    return "image/webp";
  if (Buffer.from(bytes.subarray(0, 5)).toString("ascii") === "%PDF-")
    return "application/pdf";
  const head = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 1024)))
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .trimStart();
  if (/^(?:<\?xml[^>]*>\s*)?<svg(?:\s|>)/i.test(head)) return "image/svg+xml";
  return null;
}

const protocolExtensionByType: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "application/pdf": "pdf",
};

function portableAssetExtension(filename: string) {
  const extension = assetFileExtension(filename);
  // Unusual extensions stay downloadable even if removing characters would
  // accidentally turn them into a previewable extension (e.g. .pn!g).
  // Keep immutable names within the existing 64-character database keys.
  return /^[a-z0-9_-]{1,22}$/.test(extension) ? extension : "bin";
}

export async function prepareProtocolAsset(
  bytes: Uint8Array,
  filename?: string,
) {
  if (filename) validateAssetFilename(filename);
  const detected = detectProtocolAssetMediaType(bytes);
  const mediaType = filename
    ? assetMediaTypeForFilename(filename)
    : (detected ?? "application/octet-stream");
  const extension = filename
    ? portableAssetExtension(filename)
    : (protocolExtensionByType[mediaType] ?? "bin");
  if (bytes.byteLength > ASSET_LIMITS.fileBytes)
    throw fail(
      "ASSET_TOO_LARGE",
      "The file exceeds the 10 MB upload limit",
      413,
      {
        retryable: true,
        nextAction: "Upload a file no larger than 10 MB.",
      },
    );
  if (mediaType === "application/octet-stream")
    return {
      bytes: Buffer.from(bytes),
      mediaType,
      extension,
      width: null,
      height: null,
    };

  if (!bytes.byteLength || detected !== mediaType)
    throw fail(
      "ASSET_MEDIA_TYPE_INVALID",
      "The file does not contain valid bytes for its extension",
      400,
      {
        retryable: true,
        nextAction: "Upload a valid file matching its extension.",
      },
    );
  let validated = Buffer.from(bytes);
  let width: number | null = null;
  let height: number | null = null;
  if (mediaType === "application/pdf") {
    const tail = validated
      .subarray(Math.max(0, validated.length - 1024))
      .toString("ascii");
    if (!tail.includes("%%EOF"))
      throw fail("ASSET_MEDIA_TYPE_INVALID", "The PDF is malformed", 400, {
        retryable: true,
        nextAction: "Upload a valid PDF file.",
      });
  } else {
    if (mediaType === "image/svg+xml") {
      try {
        validated = sanitizeSvg(validated);
      } catch {
        throw fail(
          "ASSET_MEDIA_TYPE_INVALID",
          "The SVG is unsafe or malformed",
          400,
          {
            retryable: true,
            nextAction:
              "Upload a valid self-contained SVG without scripts or external resources.",
          },
        );
      }
    }
    try {
      const metadata = await sharp(validated, {
        animated: true,
        limitInputPixels: ASSET_LIMITS.pixels,
      }).metadata();
      if (!metadata.width || !metadata.height || (metadata.pages ?? 1) > 1)
        throw new Error("invalid image dimensions");
      width = metadata.width;
      height = metadata.height;
      if (width * height > ASSET_LIMITS.pixels)
        throw fail(
          "ASSET_TOO_LARGE",
          "The image exceeds the pixel limit",
          413,
          {
            retryable: true,
            nextAction: "Upload an image with fewer pixels.",
          },
        );
    } catch (error) {
      if ((error as { code?: string }).code === "ASSET_TOO_LARGE") throw error;
      throw fail(
        "ASSET_MEDIA_TYPE_INVALID",
        "The image could not be decoded",
        400,
        {
          retryable: true,
          nextAction: "Upload a valid, non-animated image file.",
        },
      );
    }
  }
  return {
    bytes: validated,
    mediaType,
    extension,
    width,
    height,
  };
}

export async function ingestProtocolAsset(args: {
  principal: Principal;
  canonicalName: string;
  originalFilename: string;
  bytes: Uint8Array;
  sourceAliases?: string[];
  protocolDraftId?: string;
  proposalEditId?: string;
}) {
  const name = CANONICAL_ASSET_NAME_PATTERN.exec(args.canonicalName);
  if (!name)
    throw fail("ASSET_REFERENCE_INVALID", "The asset name is malformed", 400);
  const prepared = await prepareProtocolAsset(args.bytes, args.canonicalName);
  const { mediaType } = prepared;
  const extension = name[3]!;
  const sha256 = digest(prepared.bytes);
  if (!shortSha256(sha256, name[2]!.length).startsWith(name[2]!))
    throw fail(
      "ASSET_HASH_MISMATCH",
      "The asset name does not match its content hash",
      400,
    );
  const existing = await prisma.asset.findUnique({
    where: { canonicalName: args.canonicalName },
  });
  if (existing) {
    if (existing.sha256 !== sha256)
      throw fail(
        "ASSET_HASH_MISMATCH",
        "The asset name identifies different bytes",
        409,
      );
    if (
      (args.protocolDraftId &&
        existing.protocolDraftId !== args.protocolDraftId) ||
      (args.proposalEditId && existing.proposalEditId !== args.proposalEditId)
    )
      throw fail(
        "ASSET_NOT_FOUND",
        "The asset name is not available in this staging container",
        404,
      );
    return presentProtocolAsset(existing);
  }
  await ensureAssetCreator(args.principal);
  const assetGuid = name[1]!;
  const assetId = args.canonicalName;
  const objectKey = `assets/${assetGuid}/original/${sha256}`;
  await assetStore().put(objectKey, prepared.bytes, {
    contentType: mediaType,
    sha256,
  });
  const asset = await prisma.asset.create({
    data: {
      id: assetId,
      status: "ready",
      originalFilename: args.originalFilename,
      safeFilename: args.canonicalName,
      mediaType,
      byteSize: prepared.bytes.byteLength,
      sha256,
      width: prepared.width,
      height: prepared.height,
      objectKey,
      createdBy: args.principal.userId,
      createdVia:
        args.principal.channel === "draft-workspace"
          ? "workspace"
          : args.principal.channel,
      mcpClientGrantId: args.principal.clientGrantId,
      canonicalName: args.canonicalName,
      shortSha: name[2]!,
      extension,
      sourceAliases: args.sourceAliases ?? [],
      protocolDraftId: args.protocolDraftId,
      proposalEditId: args.proposalEditId,
      readyAt: new Date(),
    },
  });
  return presentProtocolAsset(asset);
}

export function presentProtocolAsset(asset: {
  canonicalName: string | null;
  sha256: string | null;
  mediaType: string | null;
  byteSize: number | null;
  originalFilename: string;
  width?: number | null;
  height?: number | null;
}) {
  if (
    !asset.canonicalName ||
    !asset.sha256 ||
    !asset.mediaType ||
    asset.byteSize == null
  )
    throw fail("ASSET_NOT_READY", "Asset representation is not ready", 409);
  return {
    name: asset.canonicalName,
    sha256: asset.sha256,
    mediaType: asset.mediaType,
    byteSize: asset.byteSize,
    originalFilename: asset.originalFilename,
    width: asset.width ?? null,
    height: asset.height ?? null,
    sourcePath: `./assets/${asset.canonicalName}`,
    contentUrl: `/assets/${asset.canonicalName}`,
  };
}
const MCP_UPLOAD_TTL_MS = 10 * 60 * 1000;
export function safeAssetFilename(original: string, mediaType: string) {
  const extension =
    protocolExtensionByType[mediaType] ?? portableAssetExtension(original);
  const base =
    original
      .normalize("NFKD")
      .replace(/\.[^.]+$/, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 160)
      .replace(/-+$/g, "") || "file";
  return `${base}.${extension}`;
}

/** Downloads must not execute uploaded HTML or other active file formats. */
export function assetContentDisposition(
  filename: string,
  downloadFilename = filename,
) {
  const safe = downloadFilename.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `${isPreviewableAsset(filename) ? "inline" : "attachment"}; filename="${safe}"`;
}

const SVG_TAGS = [
  "svg",
  "g",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "defs",
  "clipPath",
  "mask",
  "linearGradient",
  "radialGradient",
  "stop",
  "pattern",
  "use",
  "title",
  "desc",
];
const SVG_ATTRS = [
  "viewBox",
  "width",
  "height",
  "x",
  "y",
  "x1",
  "x2",
  "y1",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "d",
  "points",
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "stroke-opacity",
  "opacity",
  "transform",
  "font-family",
  "font-size",
  "font-weight",
  "text-anchor",
  "dominant-baseline",
  "offset",
  "stop-color",
  "stop-opacity",
  "clip-path",
  "mask",
  "id",
  "class",
  "role",
  "aria-label",
  "style",
];

export function sanitizeSvg(bytes: Uint8Array) {
  const source = Buffer.from(bytes).toString("utf8");
  if (!source.trim() || /<!DOCTYPE|<!ENTITY/i.test(source))
    throw fail(
      "ASSET_SVG_UNSAFE",
      "SVG document declarations and entities are not allowed",
      400,
    );
  if (source.length > ASSET_LIMITS.fileBytes * 2)
    throw fail("ASSET_TOO_LARGE", "SVG is too large", 413);
  if ((source.match(/<[A-Za-z][^>]*>/g) ?? []).length > 50_000)
    throw fail("ASSET_SVG_UNSAFE", "SVG is too complex", 400);
  const clean = sanitizeHtml(source, {
    allowedTags: SVG_TAGS,
    allowedAttributes: { "*": SVG_ATTRS },
    allowedSchemes: [],
    allowProtocolRelative: false,
    disallowedTagsMode: "discard",
    parser: { lowerCaseTags: false, lowerCaseAttributeNames: false },
    exclusiveFilter(frame) {
      return (
        Object.keys(frame.attribs).some(
          (name) =>
            /^on/i.test(name) || name === "href" || name === "xlink:href",
        ) ||
        Object.values(frame.attribs).some((value) =>
          /(?:url\s*\(\s*['"]?\s*(?:https?:|data:|javascript:)|javascript:|expression\s*\(|@import|-moz-binding)/i.test(
            value,
          ),
        )
      );
    },
  });
  if (!/<svg(?:\s|>)/.test(clean))
    throw fail(
      "ASSET_SVG_UNSAFE",
      "SVG did not contain a safe root element",
      400,
    );
  return Buffer.from(clean);
}

async function inspectAndDerive(input: {
  bytes: Uint8Array;
  declaredMediaType: string;
  filename: string;
  mcp?: boolean;
}) {
  const prepared = await prepareProtocolAsset(input.bytes, input.filename);
  const { bytes: original, mediaType: actual, width, height } = prepared;
  const safeFilename = safeAssetFilename(input.filename, actual);
  if (!isPreviewableAsset(input.filename))
    return {
      actual,
      original,
      width,
      height,
      safeFilename,
      preview: null,
      previewWidth: null,
      previewHeight: null,
    };
  let preview = await sharp(original, { limitInputPixels: ASSET_LIMITS.pixels })
    .rotate()
    .resize({
      width: ASSET_LIMITS.previewLongestSide,
      height: ASSET_LIMITS.previewLongestSide,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 82 })
    .toBuffer({ resolveWithObject: true });
  if (preview.data.byteLength > ASSET_LIMITS.mcpPreviewBytes)
    preview = await sharp(original, { limitInputPixels: ASSET_LIMITS.pixels })
      .rotate()
      .resize({
        width: 1600,
        height: 1600,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 65 })
      .toBuffer({ resolveWithObject: true });
  if (preview.data.byteLength > ASSET_LIMITS.mcpPreviewBytes)
    throw fail(
      "ASSET_UPLOAD_FAILED",
      "A bounded preview could not be generated",
      422,
    );
  return {
    actual,
    original,
    width,
    height,
    preview: preview.data,
    previewWidth: preview.info.width,
    previewHeight: preview.info.height,
    safeFilename,
  };
}

export function presentAsset(asset: AssetRow, includeSnippets = false) {
  if (
    asset.status !== "ready" ||
    !asset.mediaType ||
    asset.byteSize == null ||
    !asset.sha256
  )
    throw fail("ASSET_NOT_READY", "Asset is not ready", 409);
  const sourcePath = asset.canonicalName
    ? `./assets/${asset.canonicalName}`
    : `./assets/${asset.id}/${asset.safeFilename}`;
  const filename = asset.canonicalName ?? asset.safeFilename;
  const publicId = asset.canonicalName
    ? (CANONICAL_ASSET_NAME_PATTERN.exec(asset.canonicalName)?.[1] ?? asset.id)
    : asset.id;
  const label = `fig-${filename.replace(/\.[^.]+$/, "").replace(/[^a-z0-9-]/g, "-")}`;
  return {
    id: publicId,
    status: includeSnippets ? ("staged" as const) : asset.status,
    sourcePath,
    filename,
    originalFilename: asset.originalFilename,
    mediaType: asset.mediaType,
    byteSize: asset.byteSize,
    sha256: asset.sha256,
    width: asset.width,
    height: asset.height,
    ...(includeSnippets
      ? isPreviewableAsset(filename)
        ? {
            imageMyst: `![TODO: describe ${filename}](${sourcePath})`,
            figureMyst: `:::{figure} ${sourcePath}\n:label: ${label}\n:alt: TODO: describe ${filename}\n:width: 80%\n\nTODO: add a figure caption.\n:::`,
          }
        : { imageMyst: `[Download ${filename}](${sourcePath})` }
      : {}),
  };
}

function validateAssetFilename(filename: string) {
  if (!filename.trim() || filename.includes("\0"))
    throw fail("ASSET_INVALID", "A valid filename is required", 400);
  if ([...filename].length > ASSET_LIMITS.filenameCharacters)
    throw fail("ASSET_INVALID", "Filename is too long", 400);
}

async function ensureAssetCreator(principal: Principal) {
  // A workspace acts for an existing account; never create or mutate that account.
  if (principal.channel === "draft-workspace") return;
  await prisma.user.upsert({
    where: { id: principal.userId },
    update: { displayName: principal.displayName },
    create: {
      id: principal.userId,
      displayName: principal.displayName,
    },
  });
}

const apiOrigin = () =>
  (
    process.env.API_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 3000}`
  ).replace(/\/$/, "");

export async function createMcpAssetUploadCapability(args: {
  principal: Principal;
  filename: string;
  declaredMediaType: string;
  stagingDocumentId: string;
  stagingDraftId: string;
  expectedSha256?: string;
}) {
  validateAssetFilename(args.filename);
  if (args.principal.channel !== "mcp" || !args.principal.clientGrantId)
    throw fail(
      "DRAFT_ASSET_NOT_ALLOWED",
      "A draft-bound MCP grant is required",
      403,
    );

  const now = new Date();
  const [draft, grant] = await Promise.all([
    prisma.editorialDraft.findFirst({
      where: {
        id: args.stagingDraftId,
        documentId: args.stagingDocumentId,
        assignedTo: args.principal.userId,
        status: "open",
        proposalId: null,
      },
      select: { id: true },
    }),
    prisma.mcpClientGrant.findFirst({
      where: {
        id: args.principal.clientGrantId,
        userId: args.principal.userId,
        user: { disabledAt: null },
        revokedAt: null,
        expiresAt: { gt: now },
      },
      select: { id: true },
    }),
  ]);
  if (!draft || !grant)
    throw fail(
      "DRAFT_ASSET_NOT_ALLOWED",
      "The draft or MCP grant no longer permits asset uploads",
      403,
    );

  await ensureAssetCreator(args.principal);
  const assetId = assetGuid();
  const uploadToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + MCP_UPLOAD_TTL_MS);
  await prisma.asset.create({
    data: {
      id: assetId,
      status: "uploading",
      originalFilename: args.filename,
      safeFilename: "pending",
      createdBy: args.principal.userId,
      createdVia: "mcp",
      mcpClientGrantId: args.principal.clientGrantId,
      stagingDocumentId: args.stagingDocumentId,
      stagingDraftId: args.stagingDraftId,
      uploadCapability: {
        create: {
          tokenHash: digest(Buffer.from(uploadToken)),
          declaredMediaType: args.declaredMediaType,
          expectedSha256: args.expectedSha256?.toLocaleLowerCase(),
          expiresAt,
        },
      },
    },
  });

  const maxBytes = ASSET_LIMITS.fileBytes;
  return {
    assetId,
    uploadUrl: `${apiOrigin()}/api/v1/assets/${assetId}/mcp-upload`,
    uploadToken,
    expiresAt: expiresAt.toISOString(),
    maxBytes,
    transport: "multipart/form-data" as const,
    fileField: "file",
    instructions:
      "Upload the original file bytes with multipart/form-data. For Codex or Claude Code, run curl with --fail-with-body and --form 'file=@/absolute/path;type=<mediaType>', plus an Authorization: Bearer <uploadToken> header, against uploadUrl. Do not base64-encode the file. If raw multipart upload is unavailable or fails, stop and report the error; never substitute encoded image data.",
    proposalCreated: false,
    liveDocumentChanged: false,
  };
}

async function finishAssetUpload(args: {
  assetId: string;
  filename: string;
  declaredMediaType: string;
  bytes: Uint8Array;
  expectedSha256?: string;
  mcp: boolean;
}) {
  let originalKey: string | undefined, previewKey: string | undefined;
  try {
    const result = await inspectAndDerive({
      bytes: args.bytes,
      declaredMediaType: args.declaredMediaType,
      filename: args.filename,
      mcp: args.mcp,
    });
    const sha256 = digest(result.original);
    if (
      args.expectedSha256 &&
      args.expectedSha256.toLocaleLowerCase() !== sha256
    )
      throw fail(
        "ASSET_HASH_MISMATCH",
        "The uploaded asset hash did not match",
        400,
      );
    const previewSha256 = result.preview ? digest(result.preview) : null;
    originalKey = `assets/${args.assetId}/original/${sha256}`;
    if (previewSha256)
      previewKey = `assets/${args.assetId}/preview/${previewSha256}`;
    await assetStore().put(originalKey, result.original, {
      contentType: result.actual,
      sha256,
    });
    if (previewKey && result.preview && previewSha256)
      await assetStore().put(previewKey, result.preview, {
        contentType: "image/webp",
        sha256: previewSha256,
      });
    const row = await prisma.asset.update({
      where: { id: args.assetId },
      data: {
        status: "ready",
        safeFilename: result.safeFilename,
        mediaType: result.actual,
        byteSize: result.original.byteLength,
        sha256,
        width: result.width,
        height: result.height,
        objectKey: originalKey,
        previewMediaType: result.preview ? "image/webp" : null,
        previewByteSize: result.preview?.byteLength ?? null,
        previewSha256,
        previewWidth: result.previewWidth,
        previewHeight: result.previewHeight,
        previewObjectKey: previewKey,
        readyAt: new Date(),
      },
    });
    return presentAsset(row, true);
  } catch (raw) {
    if (originalKey)
      await assetStore()
        .delete(originalKey)
        .catch(() => undefined);
    if (previewKey)
      await assetStore()
        .delete(previewKey)
        .catch(() => undefined);
    const error = raw as Error & { code?: string };
    await prisma.asset
      .update({
        where: { id: args.assetId },
        data: {
          status: "failed",
          failedAt: new Date(),
          failureCode: error.code ?? "ASSET_UPLOAD_FAILED",
          objectKey: originalKey,
          previewObjectKey: previewKey,
        },
      })
      .catch(() => undefined);
    if (!error.code)
      throw fail("ASSET_UPLOAD_FAILED", "The asset upload failed", 500);
    throw error;
  }
}

export async function completeMcpAssetUpload(args: {
  assetId: string;
  uploadToken: string;
  bytes: Uint8Array;
}) {
  if (!/^[A-Za-z0-9_-]{40,100}$/.test(args.uploadToken))
    throw fail("ASSET_UPLOAD_CAPABILITY_INVALID", "Upload not authorized", 401);
  const tokenHash = digest(Buffer.from(args.uploadToken));
  const capability = await prisma.assetUploadCapability.findUnique({
    where: { tokenHash },
    include: {
      asset: {
        include: { stagingDraft: true, mcpClientGrant: true },
      },
    },
  });
  if (!capability || capability.assetId !== args.assetId)
    throw fail("ASSET_UPLOAD_CAPABILITY_INVALID", "Upload not authorized", 401);

  const now = new Date();
  const asset = capability.asset;
  if (capability.expiresAt <= now)
    throw fail(
      "ASSET_UPLOAD_CAPABILITY_EXPIRED",
      "The upload capability expired; call assets_upload_start again",
      410,
    );
  if (
    asset.status !== "uploading" ||
    capability.consumedAt ||
    asset.stagingDraft?.status !== "open" ||
    asset.stagingDraft.proposalId ||
    asset.stagingDraft.assignedTo !== asset.createdBy ||
    !asset.mcpClientGrant ||
    asset.mcpClientGrant.userId !== asset.createdBy ||
    asset.mcpClientGrant.revokedAt ||
    asset.mcpClientGrant.expiresAt <= now
  )
    throw fail(
      "ASSET_UPLOAD_CAPABILITY_USED",
      "The upload capability is no longer usable; call assets_upload_start again",
      409,
    );

  const claimed = await prisma.assetUploadCapability.updateMany({
    where: {
      assetId: args.assetId,
      tokenHash,
      consumedAt: null,
      expiresAt: { gt: now },
    },
    data: { consumedAt: now },
  });
  if (claimed.count !== 1)
    throw fail(
      "ASSET_UPLOAD_CAPABILITY_USED",
      "The upload capability is no longer usable; call assets_upload_start again",
      409,
    );

  return finishAssetUpload({
    assetId: asset.id,
    filename: asset.originalFilename,
    declaredMediaType: capability.declaredMediaType,
    bytes: args.bytes,
    expectedSha256: capability.expectedSha256 ?? undefined,
    mcp: true,
  });
}

export async function ingestAsset(args: {
  principal: Principal;
  filename: string;
  declaredMediaType: string;
  bytes: Uint8Array;
  stagingDocumentId?: string;
  stagingDraftId?: string;
  expectedSha256?: string;
}) {
  validateAssetFilename(args.filename);
  const id = assetGuid();
  await ensureAssetCreator(args.principal);
  if (args.stagingDocumentId) {
    const document = await prisma.document.findFirst({
      where: {
        id: args.stagingDocumentId,
        deletedAt: null,
        ...(await readableDocument(args.principal.userId)),
      },
    });
    if (!document)
      throw fail("ASSET_NOT_FOUND", "Staging document not found", 404);
  }
  await prisma.asset.create({
    data: {
      id,
      status: "uploading",
      originalFilename: args.filename,
      safeFilename: "pending",
      createdBy: args.principal.userId,
      createdVia:
        args.principal.channel === "draft-workspace"
          ? "workspace"
          : args.principal.channel,
      mcpClientGrantId: args.principal.clientGrantId,
      stagingDocumentId: args.stagingDocumentId,
      stagingDraftId: args.stagingDraftId,
    },
  });
  return finishAssetUpload({
    assetId: id,
    filename: args.filename,
    declaredMediaType: args.declaredMediaType,
    bytes: args.bytes,
    expectedSha256: args.expectedSha256,
    mcp: args.principal.channel === "mcp",
  });
}

function uniqueReferences(contentMyst: string) {
  const parsed = parseAssetReferences(contentMyst);
  return {
    parsed,
    ids: [...new Set(parsed.map((reference) => reference.assetId))],
  };
}

export async function validateAssetReferences(
  tx: AssetTx,
  args: {
    contentMyst: string;
    documentId: string;
    principal: Principal;
    draftId?: string;
    verifyOriginals?: boolean;
  },
) {
  const { parsed, ids } = uniqueReferences(args.contentMyst);
  if (!ids.length) return { parsed, ids };
  const names = [
    ...new Set(
      parsed.flatMap((reference) =>
        reference.assetName ? [reference.assetName] : [],
      ),
    ),
  ];
  const assets = await tx.asset.findMany({
    // Protocol uploads use the entire canonical filename as their row ID;
    // older uploads use the shorter asset GUID. Resolve canonical paths by name.
    where: { OR: [{ id: { in: ids } }, { canonicalName: { in: names } }] },
    include: {
      references: {
        where: { documentId: args.documentId },
        select: { id: true },
      },
    },
  });
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const byName = new Map(assets.map((asset) => [asset.canonicalName, asset]));
  const resolvedIds = new Set<string>();
  for (const reference of parsed) {
    const asset = reference.assetName
      ? byName.get(reference.assetName)
      : byId.get(reference.assetId);
    const pathFilename = reference.sourcePath.slice(
      reference.sourcePath.lastIndexOf("/") + 1,
    );
    const previouslyAttached = Boolean(asset?.references.length);
    const webStaged =
      asset?.createdBy === args.principal.userId &&
      !asset.stagingDraftId &&
      (!asset.stagingDocumentId || asset.stagingDocumentId === args.documentId);
    const mcpStaged =
      asset?.createdBy === args.principal.userId &&
      asset.stagingDraftId === args.draftId &&
      asset.mcpClientGrantId === args.principal.clientGrantId;
    if (
      !asset ||
      asset.status !== "ready" ||
      pathFilename !== asset.safeFilename ||
      (reference.assetName !== undefined &&
        reference.assetName !== asset.canonicalName) ||
      !(
        previouslyAttached ||
        (args.principal.channel === "mcp" ? mcpStaged : webStaged)
      )
    )
      throw fail(
        "ASSET_NOT_FOUND",
        "A managed asset reference is unavailable",
        404,
        {
          supportProfile: "biotic-myst-v1",
          diagnostics: [
            {
              code: "ASSET_NOT_FOUND",
              severity: "error",
              message:
                "A managed asset is missing or unauthorized. Upload an accessible file and use its returned sourcePath.",
              documentId: args.documentId,
              range: reference.range,
            },
          ],
        },
      );
    // Revert must validate retained original bytes before viewer validation or
    // publication, including files no longer referenced by the current body.
    if (args.verifyOriginals && !resolvedIds.has(asset.id)) {
      if (!asset.objectKey)
        throw fail("ASSET_NOT_FOUND", "A retained file is unavailable", 404);
      let original;
      try {
        original = await assetStore().get(asset.objectKey);
      } catch {
        throw fail("ASSET_NOT_FOUND", "A retained file is unavailable", 404);
      }
      if (
        original.bytes.byteLength !== asset.byteSize ||
        digest(original.bytes) !== asset.sha256
      )
        throw fail(
          "ASSET_INTEGRITY_ERROR",
          "Retained asset hash mismatch",
          500,
        );
    }
    resolvedIds.add(asset.id);
  }
  await validateContentViewers(
    args.contentMyst,
    async (path) => {
      const reference = parsed.find((item) => item.sourcePath === path);
      const asset = reference?.assetName
        ? byName.get(reference.assetName)
        : byId.get(reference?.assetId ?? "");
      if (!asset?.objectKey) throw new Error("Viewer asset is unavailable.");
      return (await assetStore().get(asset.objectKey)).bytes;
    },
    args.documentId,
  );
  return { parsed, ids: [...resolvedIds] };
}

export async function createRevisionAssetReferences(
  tx: AssetTx,
  args: {
    contentMyst: string;
    documentId: string;
    revisionNumber: number;
    verifyOriginals?: boolean;
    principal: Principal;
  },
) {
  assertPublishable(args.contentMyst, args.documentId);
  const validated = await validateAssetReferences(tx, args);
  if (validated.ids.length) {
    await tx.assetReference.createMany({
      data: validated.ids.map((assetId) => ({
        assetId,
        documentId: args.documentId,
        revisionNumber: args.revisionNumber,
        referenceKind: "revision" as const,
      })),
    });
    await tx.asset.updateMany({
      where: { id: { in: validated.ids }, createdBy: args.principal.userId },
      data: { stagingDocumentId: args.documentId },
    });
  }
  return validated.ids;
}

export async function createProposalAssetReferences(
  tx: AssetTx,
  args: {
    contentMyst: string;
    documentId: string;
    proposalId: string;
    principal: Principal;
    draftId?: string;
  },
) {
  assertPublishable(args.contentMyst, args.documentId);
  const validated = await validateAssetReferences(tx, args);
  if (validated.ids.length)
    await tx.assetReference.createMany({
      data: validated.ids.map((assetId) => ({
        assetId,
        documentId: args.documentId,
        proposalId: args.proposalId,
        referenceKind: "proposal" as const,
      })),
      skipDuplicates: true,
    });
  return validated.ids;
}

export async function documentAssetManifest(
  contentMyst: string,
  documentId: string,
) {
  const { parsed, ids } = uniqueReferences(contentMyst);
  if (!ids.length) return [];
  const assets = await prisma.asset.findMany({
    where: {
      id: { in: ids },
      status: "ready",
      references: { some: { documentId } },
    },
  });
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  return ids.flatMap((id) => {
    const asset = byId.get(id);
    if (!asset) return [];
    const metadata = presentAsset(asset);
    return [
      {
        id: metadata.id,
        sourcePath: metadata.sourcePath,
        filename: metadata.filename,
        mediaType: metadata.mediaType,
        byteSize: metadata.byteSize,
        sha256: metadata.sha256,
        width: metadata.width,
        height: metadata.height,
        occurrences: parsed
          .filter((item) => item.assetId === id)
          .map((item) => ({
            alt: item.alt ?? null,
            label: item.label ?? null,
            captionText: item.captionText ?? null,
          })),
      },
    ];
  });
}

export async function loadAuthorizedAsset(
  principal: Principal,
  assetId: string,
) {
  const asset = await prisma.asset.findFirst({
    where: {
      id: assetId,
      status: "ready",
      OR: [
        {
          createdBy: principal.userId,
          references: { none: { referenceKind: "revision" } },
        },
        {
          references: {
            some: { document: await readableDocument(principal.userId) },
          },
        },
      ],
    },
    include: { references: true },
  });
  if (!asset) throw fail("ASSET_NOT_FOUND", "Asset not found", 404);
  return asset;
}

export async function proposalAssetChanges(
  baseMyst: string,
  proposedMyst: string,
) {
  const before = new Set(
    parseAssetReferences(baseMyst).map((item) => item.assetId),
  );
  const after = new Set(
    parseAssetReferences(proposedMyst).map((item) => item.assetId),
  );
  const added = [...after].filter((id) => !before.has(id));
  const removed = [...before].filter((id) => !after.has(id));
  if (added.length === 1 && removed.length === 1) {
    const assets = await prisma.asset.findMany({
      where: { id: { in: [added[0]!, removed[0]!] }, status: "ready" },
    });
    const byId = new Map(assets.map((asset) => [asset.id, asset]));
    const oldAsset = byId.get(removed[0]!);
    const newAsset = byId.get(added[0]!);
    if (oldAsset && newAsset)
      return [
        {
          kind: "replaced" as const,
          before: presentAsset(oldAsset),
          after: presentAsset(newAsset),
        },
      ];
  }
  const changes: Array<{ id: string; kind: "added" | "removed" }> = [
    ...added.map((id) => ({ id, kind: "added" as const })),
    ...removed.map((id) => ({ id, kind: "removed" as const })),
  ];
  const assets = await prisma.asset.findMany({
    where: { id: { in: changes.map((item) => item.id) }, status: "ready" },
  });
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  return changes.flatMap((change) => {
    const asset = byId.get(change.id);
    return asset ? [{ kind: change.kind, asset: presentAsset(asset) }] : [];
  });
}

export async function cleanupStagedAssets(
  before = new Date(Date.now() - 24 * 60 * 60 * 1000),
) {
  const now = new Date();
  const collectible: Prisma.AssetWhereInput = {
    status: { in: ["uploading", "ready", "failed"] },
    createdAt: { lt: before },
    references: { none: {} },
    savedEdits: { none: {} },
    // Submitted drafts have no revision/proposal references until acceptance.
    // Retain their uploads until publication, discard, or explicit expiration.
    NOT: {
      OR: [
        {
          protocolDraft: {
            is: {
              OR: [
                { status: "committing" },
                {
                  status: { in: ["ready", "in_progress"] },
                  OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
                },
              ],
            },
          },
        },
        { stagingDraft: { is: { status: "open" } } },
      ],
    },
  };
  const rows = await prisma.asset.findMany({ where: collectible });
  let deleted = 0;
  for (const row of rows) {
    // A draft or saved edit may have retained the asset since the initial scan.
    const result = await prisma.asset.deleteMany({
      where: { ...collectible, id: row.id },
    });
    if (!result.count) continue;
    deleted += result.count;
    let cleanupFailed = false;
    if (row.objectKey)
      await assetStore()
        .delete(row.objectKey)
        .catch(() => {
          cleanupFailed = true;
        });
    if (row.previewObjectKey)
      await assetStore()
        .delete(row.previewObjectKey)
        .catch(() => {
          cleanupFailed = true;
        });
    if (cleanupFailed)
      throw fail(
        "ASSET_UPLOAD_FAILED",
        "An orphaned asset object could not be cleaned",
        500,
      );
  }
  return deleted;
}
