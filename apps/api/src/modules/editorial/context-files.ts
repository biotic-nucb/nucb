import { posix } from "node:path";
import { Unzip, UnzipInflate } from "fflate";
import { fail } from "../../auth/principal.js";

export const AI_CONTEXT_LIMITS = {
  totalBytes: 100 * 1024 * 1024,
  fileBytes: 20 * 1024 * 1024,
  entries: 1000,
  uploads: 100,
} as const;

export type ContextFile = { filename: string; bytes: Uint8Array };

function safePath(filename: string) {
  const path = filename.replace(/\\/g, "/");
  if (
    path.startsWith("/") ||
    /^[a-z]:/i.test(path) ||
    path.includes("\0") ||
    path.split("/").includes("..")
  )
    throw fail(
      "AI_CONTEXT_PATH_INVALID",
      "Context files must use relative paths without '..'",
      400,
    );
  const normalized = posix.normalize(path).normalize("NFC");
  if (normalized === ".")
    throw fail(
      "AI_CONTEXT_PATH_INVALID",
      "A context filename is required",
      400,
    );
  return normalized;
}

/** Expand archives in memory first. Loose files override archived copies. */
export function expandContextFiles(uploads: ContextFile[]) {
  const files = new Map<string, Uint8Array>();
  let totalBytes = 0;
  let entries = 0;
  const count = (size: number) => {
    totalBytes += size;
    if (totalBytes > AI_CONTEXT_LIMITS.totalBytes)
      throw fail(
        "AI_CONTEXT_TOO_LARGE",
        "Expanded AI context exceeds 100 MiB",
        413,
      );
  };
  const entry = () => {
    if (++entries > AI_CONTEXT_LIMITS.entries)
      throw fail(
        "AI_CONTEXT_TOO_MANY_FILES",
        "AI context contains too many files",
        413,
      );
  };
  for (const upload of uploads.filter((file) =>
    /\.zip$/i.test(file.filename),
  )) {
    // Unzip's streaming parser also accepts arbitrary non-ZIP bytes. Require
    // a ZIP signature and fully decoded entries.
    const signature = Buffer.from(upload.bytes.subarray(0, 4)).toString("hex");
    if (!["504b0304", "504b0506"].includes(signature))
      throw fail("AI_CONTEXT_ZIP_INVALID", "The uploaded ZIP is invalid", 400);
    const archive = Buffer.from(upload.bytes);
    let end = -1;
    for (
      let offset = archive.length - 22;
      offset >= Math.max(0, archive.length - 65557);
      offset--
    ) {
      if (
        archive.readUInt32LE(offset) === 0x06054b50 &&
        offset + 22 + archive.readUInt16LE(offset + 20) === archive.length
      ) {
        end = offset;
        break;
      }
    }
    if (
      end < 0 ||
      archive.readUInt16LE(end + 4) !== 0 ||
      archive.readUInt16LE(end + 6) !== 0
    )
      throw fail(
        "AI_CONTEXT_ZIP_INVALID",
        "The uploaded ZIP is incomplete or unsupported",
        400,
      );
    let archiveEntries = 0;
    let started = 0;
    let completed = 0;
    const unzip = new Unzip((file) => {
      entry();
      archiveEntries++;
      const path = safePath(file.name);
      if (file.name.endsWith("/")) return;
      if ((file.originalSize ?? 0) > AI_CONTEXT_LIMITS.fileBytes)
        throw fail(
          "AI_CONTEXT_TOO_LARGE",
          "An expanded context file exceeds 20 MiB",
          413,
        );
      started++;
      const chunks: Uint8Array[] = [];
      let size = 0;
      file.ondata = (error, chunk, final) => {
        if (error) throw error;
        size += chunk.byteLength;
        count(chunk.byteLength);
        if (size > AI_CONTEXT_LIMITS.fileBytes)
          throw fail(
            "AI_CONTEXT_TOO_LARGE",
            "An expanded context file exceeds 20 MiB",
            413,
          );
        chunks.push(chunk);
        if (final) {
          completed++;
          files.set(path, Buffer.concat(chunks));
        }
      };
      file.start();
    });
    unzip.register(UnzipInflate);
    try {
      // Small input chunks bound allocations even when ZIP size headers lie.
      for (let offset = 0; offset < upload.bytes.byteLength; offset += 1024)
        unzip.push(
          upload.bytes.subarray(offset, offset + 1024),
          offset + 1024 >= upload.bytes.byteLength,
        );
      if (
        started !== completed ||
        archiveEntries !== archive.readUInt16LE(end + 10)
      )
        throw new Error("Incomplete ZIP");
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode) throw error;
      throw fail(
        "AI_CONTEXT_ZIP_INVALID",
        "The uploaded ZIP is corrupt or unsupported",
        400,
      );
    }
  }
  for (const upload of uploads.filter(
    (file) => !/\.zip$/i.test(file.filename),
  )) {
    entry();
    count(upload.bytes.byteLength);
    if (upload.bytes.byteLength > AI_CONTEXT_LIMITS.fileBytes)
      throw fail("AI_CONTEXT_TOO_LARGE", "A context file exceeds 20 MiB", 413);
    files.set(safePath(upload.filename), upload.bytes);
  }
  return files;
}

export function contextFileByName(
  files: Map<string, Uint8Array>,
  filename: string,
) {
  // A loose edited file takes precedence over the same file in a ZIP folder.
  if (files.has(filename))
    return { path: filename, bytes: files.get(filename)! };
  const matches = [...files].filter(
    ([path]) => posix.basename(path) === filename,
  );
  if (matches.length > 1)
    throw fail(
      "AI_CONTEXT_FILE_AMBIGUOUS",
      `More than one uploaded file is named ${filename}`,
      400,
    );
  return matches[0] ? { path: matches[0][0], bytes: matches[0][1] } : undefined;
}
