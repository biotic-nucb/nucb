import { parseMystSource, SUPPORT_PROFILE } from "@nucb/myst";
import { createHash } from "node:crypto";
import { diffPatch, diff3Merge, type MergeRegion } from "node-diff3";
import { diffArrays } from "diff";

export const PATCH_FORMAT_VERSION = 1;
export type PatchHunk = { start: number; removed: string[]; added: string[] };
export type StoredPatch = {
  format: "nucb-line-patch";
  version: 1;
  newline: "lf";
  hunks: PatchHunk[];
};
export type DiffLine = {
  kind: "context" | "addition" | "deletion";
  value: string;
  oldLine: number | null;
  newLine: number | null;
};

export const normalizeContent = (value: string) =>
  value.replace(/\r\n?|\n/g, "\n");
/** The first standalone level-one heading is the document's display title. */
export function titleFromContent(value: string) {
  const analysis = parseMystSource(normalizeContent(value));
  const heading = analysis.title;
  if (!heading)
    throw Object.assign(
      new Error(
        "Document content must contain a level-one heading like '# Title'",
      ),
      {
        code: "DOCUMENT_TITLE_REQUIRED",
        statusCode: 400,
        supportProfile: SUPPORT_PROFILE,
        diagnostics: analysis.diagnostics.filter((item) =>
          item.code.startsWith("DOCUMENT_TITLE"),
        ),
      },
    );
  if (heading.length > 200)
    throw Object.assign(
      new Error("Document title must be at most 200 characters"),
      {
        code: "DOCUMENT_TITLE_TOO_LONG",
        supportProfile: SUPPORT_PROFILE,
        diagnostics: analysis.diagnostics.filter((item) =>
          item.code.startsWith("DOCUMENT_TITLE"),
        ),
        statusCode: 400,
      },
    );
  return heading;
}
export const contentHash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const splitLines = (value: string) =>
  value.match(/[^\n]*\n|[^\n]+/g) ?? [];

/** Application-owned persisted patch format; never store a dependency object. */
export const documentPatchCodec = {
  createPatch(parent: string, revision: string): StoredPatch {
    const hunks = diffPatch(splitLines(parent), splitLines(revision)).map(
      (hunk) => ({
        start: hunk.buffer1.offset,
        removed: hunk.buffer1.chunk,
        added: hunk.buffer2.chunk,
      }),
    );
    return { format: "nucb-line-patch", version: 1, newline: "lf", hunks };
  },
  applyForward(parent: string, patch: StoredPatch): string {
    validatePatch(patch);
    const legacyContent = wholeContentReplacement(patch, "forward", parent);
    if (legacyContent !== undefined) return legacyContent;
    const lines = splitLines(parent);
    let offset = 0;
    for (const hunk of patch.hunks) {
      const start = hunk.start + offset;
      if (
        start < 0 ||
        lines.slice(start, start + hunk.removed.length).join("") !==
          hunk.removed.join("")
      ) {
        throw integrityError("Patch does not match its parent content");
      }
      lines.splice(start, hunk.removed.length, ...hunk.added);
      offset += hunk.added.length - hunk.removed.length;
    }
    return lines.join("");
  },
  applyBackward(revision: string, patch: StoredPatch): string {
    validatePatch(patch);
    const legacyContent = wholeContentReplacement(patch, "backward", revision);
    if (legacyContent !== undefined) return legacyContent;
    const lines = splitLines(revision);
    // A hunk's location in the revised content is affected only by earlier
    // hunks. Later hunks occur after it and must not shift its position while
    // we walk backward.
    let precedingOffset = patch.hunks.reduce(
      (sum, hunk) => sum + hunk.added.length - hunk.removed.length,
      0,
    );
    for (const hunk of [...patch.hunks].reverse()) {
      precedingOffset -= hunk.added.length - hunk.removed.length;
      const start = hunk.start + precedingOffset;
      if (
        start < 0 ||
        lines.slice(start, start + hunk.added.length).join("") !==
          hunk.added.join("")
      ) {
        throw integrityError("Patch does not match its revision content");
      }
      lines.splice(start, hunk.added.length, ...hunk.removed);
    }
    return lines.join("");
  },
  displayDiff(from: string, to: string): DiffLine[] {
    // Display logical source lines. Stored patches retain newline terminators
    // for exact reconstruction, but a newly appended line must not make the
    // previous final line appear deleted and re-added in the viewer.
    const changes = diffArrays(displayLines(from), displayLines(to));
    const lines: DiffLine[] = [];
    let oldLine = 1;
    let newLine = 1;
    for (const change of changes) {
      for (const value of change.value) {
        if (change.removed)
          lines.push({
            kind: "deletion",
            value,
            oldLine: oldLine++,
            newLine: null,
          });
        else if (change.added)
          lines.push({
            kind: "addition",
            value,
            oldLine: null,
            newLine: newLine++,
          });
        else
          lines.push({
            kind: "context",
            value,
            oldLine: oldLine++,
            newLine: newLine++,
          });
      }
    }
    return lines;
  },
};

function displayLines(content: string): string[] {
  if (content === "") return [];
  const lines = content.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/**
 * The initial data backfill encoded whole documents as a single token. Keep
 * that persisted format readable while new patches use retained line tokens.
 */
function wholeContentReplacement(
  patch: StoredPatch,
  direction: "forward" | "backward",
  content: string,
): string | undefined {
  if (patch.hunks.length !== 1 || patch.hunks[0]?.start !== 0) return undefined;
  const hunk = patch.hunks[0];
  const expected = direction === "forward" ? hunk.removed : hunk.added;
  if (expected.join("") !== content) return undefined;
  return (direction === "forward" ? hunk.added : hunk.removed).join("");
}

export function validatePatch(patch: StoredPatch): void {
  if (
    patch?.format !== "nucb-line-patch" ||
    patch.version !== PATCH_FORMAT_VERSION ||
    patch.newline !== "lf" ||
    !Array.isArray(patch.hunks)
  ) {
    throw integrityError("Unsupported document patch format");
  }
  let prior = -1;
  for (const hunk of patch.hunks) {
    if (
      !Number.isInteger(hunk.start) ||
      hunk.start < prior ||
      !Array.isArray(hunk.removed) ||
      !Array.isArray(hunk.added) ||
      !hunk.removed.every((line) => typeof line === "string") ||
      !hunk.added.every((line) => typeof line === "string")
    ) {
      throw integrityError("Invalid document patch");
    }
    prior = hunk.start + hunk.removed.length;
  }
}

export type MergeConflict = {
  kind: "content";
  base: string;
  current: string;
  proposed: string;
};

export function hasUnresolvedMergeConflict(content: string) {
  return /^(?:<<<<<<< theirs|=======|>>>>>>> yours)$/m.test(content);
}

function conflictBlock(current: string, proposed: string) {
  const terminated = (value: string) =>
    value.length > 0 && !value.endsWith("\n") ? `${value}\n` : value;
  return `<<<<<<< theirs\n${terminated(current)}=======\n${terminated(proposed)}>>>>>>> yours\n`;
}

export function mergeContent(base: string, current: string, proposed: string) {
  const regions = diff3Merge(
    splitLines(current),
    splitLines(base),
    splitLines(proposed),
    { excludeFalseConflicts: true },
  );
  const conflicts: MergeConflict[] = [];
  let autoMergedContentMyst = "";
  let conflictedContentMyst = "";
  for (const region of regions as MergeRegion<string>[]) {
    if (region.ok) {
      const content = region.ok.join("");
      autoMergedContentMyst += content;
      conflictedContentMyst += content;
    } else if (region.conflict) {
      conflicts.push({
        kind: "content",
        base: region.conflict.o.join(""),
        current: region.conflict.a.join(""),
        proposed: region.conflict.b.join(""),
      });
      // Keep the current side in preview; callers never persist this value on conflict.
      autoMergedContentMyst += region.conflict.a.join("");
      conflictedContentMyst += conflictBlock(
        region.conflict.a.join(""),
        region.conflict.b.join(""),
      );
    }
  }
  return conflicts.length
    ? { conflicts, autoMergedContentMyst, conflictedContentMyst }
    : { contentMyst: autoMergedContentMyst };
}

export function integrityError(message: string) {
  return Object.assign(new Error(message), {
    statusCode: 500,
    code: "PATCH_INTEGRITY_FAILURE",
  });
}
