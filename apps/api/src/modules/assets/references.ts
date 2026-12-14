import { parseMystSource, SUPPORT_PROFILE } from "@nucb/myst";
import {
  CANONICAL_ASSET_NAME_PATTERN,
  CANONICAL_ASSET_PATH_PATTERN,
  MANAGED_ASSET_PATH_PATTERN,
} from "./constants.js";

export type ParsedAssetReference = {
  range?: {
    start: { line: number; column: number };
    end: { line: number; column: number };
  };
  assetId: string;
  assetName?: string;
  sourcePath: string;
  sourceStart?: number;
  sourceEnd?: number;
  alt?: string;
  label?: string;
  captionText?: string;
};

export type LocalAssetReference = {
  sourcePath: string;
  alias: string;
  sourceStart: number;
  sourceEnd: number;
};

const fail = (
  code: string,
  message: string,
  range?: ParsedAssetReference["range"],
) =>
  Object.assign(new Error(message), {
    code,
    statusCode: 400,
    supportProfile: SUPPORT_PROFILE,
    diagnostics: [{ code, severity: "error", message, range }],
  });

export function assetReferenceAlias(sourcePath: string) {
  let value = sourcePath.trim();
  if (value.startsWith("<") && value.endsWith(">")) value = value.slice(1, -1);
  const suffix = value.search(/[?#]/);
  if (suffix >= 0) value = value.slice(0, suffix);
  try {
    value = decodeURIComponent(value);
  } catch {
    // Keep malformed percent escapes literal so they produce a useful missing
    // asset error instead of aborting candidate parsing.
  }
  value = value.replace(/\\/g, "/");
  const alias = value
    .split("/")
    .filter((part) => part && part !== ".")
    .at(-1);
  return alias?.normalize("NFC") ?? "";
}

function isLocalAssetPath(sourcePath: string, image: boolean) {
  const value = sourcePath.trim();
  if (!value || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(value)) return false;
  const decoded = assetReferenceAlias(value);
  if (!decoded) return false;
  if (/^(?:\.\/)?assets\//i.test(value)) return true;
  return image
    ? /\.(?:png|jpe?g|webp|svg)$/i.test(decoded)
    : /\.pdf$/i.test(decoded);
}

/**
 * Finds local asset destinations in Markdown images/links and MyST figure/image
 * directives. Unlike parseAssetReferences, these paths may use arbitrary
 * uploaded filenames and are intended to be rewritten before proposal commit.
 */
export function findLocalAssetReferences(
  contentMyst: string,
): LocalAssetReference[] {
  return parseMystSource(contentMyst)
    .assets.flatMap((item) =>
      (item.viewerRef || isLocalAssetPath(item.sourcePath, item.image)) &&
      item.sourceStart !== undefined &&
      item.sourceEnd !== undefined
        ? [
            {
              sourcePath: item.sourcePath,
              alias: assetReferenceAlias(item.sourcePath),
              sourceStart: item.sourceStart,
              sourceEnd: item.sourceEnd,
            },
          ]
        : [],
    )
    .sort((a, b) => a.sourceStart - b.sourceStart)
    .filter(
      (item, index, all) =>
        index === 0 || item.sourceStart >= all[index - 1]!.sourceEnd,
    );
}

export function parseAssetReferences(
  contentMyst: string,
): ParsedAssetReference[] {
  const analysis = parseMystSource(contentMyst);
  // Keep the existing upload/save constraint, even though unsupported syntax is
  // otherwise editable in drafts.
  if (
    analysis.diagnostics.some(
      (item) => item.code === "INLINE_IMAGE_NOT_ALLOWED",
    )
  )
    throw fail(
      "INLINE_IMAGE_NOT_ALLOWED",
      "Inline data and blob assets are not allowed; upload the file instead",
    );
  return analysis.assets.flatMap((item) => {
    const url = item.sourcePath;
    const canonical = CANONICAL_ASSET_PATH_PATTERN.exec(url);
    const legacy = MANAGED_ASSET_PATH_PATTERN.exec(url);
    if (!canonical && !legacy && /^(?:\.\/|\/)?assets\//.test(url))
      throw fail(
        "ASSET_REFERENCE_INVALID",
        "Malformed managed asset path. Use the sourcePath returned by the upload.",
        item.position,
      );
    if (!canonical && !legacy) return [];
    const assetName = canonical?.[1];
    const parts = assetName
      ? CANONICAL_ASSET_NAME_PATTERN.exec(assetName)
      : null;
    return [
      {
        range: item.position,
        assetId: parts?.[1] ?? legacy![1]!,
        assetName,
        sourcePath: url,
        sourceStart: item.sourceStart,
        sourceEnd: item.sourceEnd,
        alt: item.alt,
        label: item.label,
        captionText: item.captionText,
      },
    ];
  });
}
