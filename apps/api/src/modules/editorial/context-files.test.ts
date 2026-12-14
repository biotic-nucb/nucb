import { describe, expect, it } from "vitest";
import { zipSync } from "fflate";
import {
  AI_CONTEXT_LIMITS,
  contextFileByName,
  expandContextFiles,
} from "./context-files.js";
import { linkedContextDocuments } from "./ai-context.js";

const bytes = (text: string) => Buffer.from(text);
const zip = (files: Record<string, Uint8Array>) => ({
  filename: "context.zip",
  bytes: zipSync(files),
});

describe("offline AI context files", () => {
  it("extracts nested paths and overlays loose files after every archive regardless of upload order", () => {
    const files = expandContextFiles([
      { filename: "document.md", bytes: bytes("edited") },
      zip({
        "document.md": bytes("original"),
        "assets/plot.svg": bytes("image"),
      }),
    ]);
    expect(Buffer.from(files.get("document.md")!).toString()).toBe("edited");
    expect(Buffer.from(files.get("assets/plot.svg")!).toString()).toBe("image");
  });
  it("allows later archives to overwrite earlier extracted files", () => {
    const files = expandContextFiles([
      zip({ "document.md": bytes("old") }),
      zip({ "document.md": bytes("new") }),
    ]);
    expect(Buffer.from(files.get("document.md")!).toString()).toBe("new");
  });
  it("finds files in ZIP wrapper folders and prefers a loose edited copy", () => {
    const files = expandContextFiles([
      zip({ "context/document.md": bytes("old") }),
      { filename: "document.md", bytes: bytes("new") },
    ]);
    expect(contextFileByName(files, "document.md")?.bytes).toEqual(
      bytes("new"),
    );
    expect(
      contextFileByName(
        new Map([["wrapper/document.md", bytes("edit")]]),
        "document.md",
      )?.path,
    ).toBe("wrapper/document.md");
  });
  it("rejects ambiguous filenames rather than picking an arbitrary main document or asset", () => {
    const files = expandContextFiles([
      zip({ "a/document.md": bytes("one"), "b/document.md": bytes("two") }),
    ]);
    expect(() => contextFileByName(files, "document.md")).toThrowError(
      expect.objectContaining({ code: "AI_CONTEXT_FILE_AMBIGUOUS" }),
    );
  });
  it.each([
    "../document.md",
    "/document.md",
    "C:\\document.md",
    "folder/../document.md",
  ])("rejects unsafe archive paths: %s", (path) => {
    expect(() =>
      expandContextFiles([zip({ [path]: bytes("edit") })]),
    ).toThrowError(
      expect.objectContaining({ code: "AI_CONTEXT_PATH_INVALID" }),
    );
  });
  it("ignores an empty ZIP when edited files are also supplied", () => {
    const files = expandContextFiles([
      zip({}),
      { filename: "document.md", bytes: bytes("edit") },
    ]);
    expect(files.size).toBe(1);
  });
  it("rejects invalid and truncated archives", () => {
    expect(() =>
      expandContextFiles([{ filename: "bad.zip", bytes: bytes("plain text") }]),
    ).toThrowError(expect.objectContaining({ code: "AI_CONTEXT_ZIP_INVALID" }));
    const valid = zip({ "document.md": bytes("edit") });
    expect(() =>
      expandContextFiles([{ ...valid, bytes: valid.bytes.slice(0, -10) }]),
    ).toThrowError(expect.objectContaining({ code: "AI_CONTEXT_ZIP_INVALID" }));
  });
  it("limits decompressed size rather than just the uploaded ZIP size", () => {
    const archive = zip({
      "too-large.txt": new Uint8Array(AI_CONTEXT_LIMITS.fileBytes + 1),
    });
    expect(archive.bytes.length).toBeLessThan(100_000);
    expect(() => expandContextFiles([archive])).toThrowError(
      expect.objectContaining({ code: "AI_CONTEXT_TOO_LARGE" }),
    );
  });
  it("enforces the file-count limit", () => {
    const archive = zip(
      Object.fromEntries(
        Array.from({ length: AI_CONTEXT_LIMITS.entries + 1 }, (_, index) => [
          `${index}.txt`,
          bytes("x"),
        ]),
      ),
    );
    expect(() => expandContextFiles([archive])).toThrowError(
      expect.objectContaining({ code: "AI_CONTEXT_TOO_MANY_FILES" }),
    );
  });
});

describe("linked context document selection", () => {
  it("selects direct Markdown links, including reference-style links, but excludes examples and external sites", () => {
    expect(
      linkedContextDocuments(
        [
          "[Page](/documents/doc_N6FTR3K8WA)",
          "[File](./doc_P7RDM4X9KA.md)",
          "[Slug](./a-guide.md)",
          "[Reference][definition]",
          "[definition]: http://localhost:5183/documents/doc_F5NKM8R2XA#details",
          "[Remote](https://elsewhere.example/documents/doc_G3TYW8N2QC)",
          "`[Example](/documents/doc_C8VQN2S4WY)`",
          "```md\n[Example](/documents/doc_S9FTR3K6NW)\n```",
        ].join("\n\n"),
      ),
    ).toEqual(["doc_N6FTR3K8WA", "doc_F5NKM8R2XA"]);
  });
});
