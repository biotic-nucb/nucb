import { parseAssetReferences } from "./references.js";

/** Only validated managed paths are allowed to become archive paths. */
export function exportAssetPaths(content: string) {
  return parseAssetReferences(content).map((reference) => ({
    assetId: reference.assetId,
    assetName: reference.assetName,
    path: reference.sourcePath.replace(/^\.\//, ""),
  }));
}
