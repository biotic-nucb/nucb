import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DOCUMENT_AUTHORING_GUIDE_ID,
  DOCUMENT_TYPE_GUIDE_IDS,
  prisma,
} from "@nucb/database";
import { contentHash } from "../documents/history.js";
import {
  authoringReference,
  loadAuthoringContext,
} from "./authoring-context.js";

const guide = {
  id: DOCUMENT_AUTHORING_GUIDE_ID,
  title: "Edited shared guide",
  contentMyst: "# Edited shared guide\n\nCurrent editorial guidance.\n",
  currentRevisionNumber: 4,
};
const specification = {
  id: DOCUMENT_TYPE_GUIDE_IDS.definition,
  title: "Definition style guide",
  contentMyst: "# Definition documents\n",
  currentRevisionNumber: 2,
};
const stored = (document: typeof guide) => ({
  ...document,
  contentSha256: contentHash(document.contentMyst),
});
function documents(rows: ReturnType<typeof stored>[]) {
  // These are the only document fields used by the loader.
  return vi.spyOn(prisma.document, "findMany").mockResolvedValue(rows as never);
}

afterEach(() => vi.restoreAllMocks());

describe("shared document authoring context", () => {
  it("loads published guidance and type-specific style guides together, preserving editorial revisions", async () => {
    const find = documents([stored(guide), stored(specification)]);
    const result = await loadAuthoringContext(["definition", "definition"]);
    expect(find).toHaveBeenCalledExactlyOnceWith({
      where: {
        id: { in: [guide.id, specification.id] },
        deletedAt: null,
        isPublic: true,
        currentRevisionNumber: { gt: 0 },
      },
    });
    expect(result.authoringGuide.contentMyst).toBe(guide.contentMyst);
    expect(authoringReference(result.authoringGuide)).toEqual({
      docGuid: guide.id,
      name: guide.title,
      revision: 4,
      contentSha256: contentHash(guide.contentMyst),
    });
    expect(result.specifications.get("definition")).toEqual(
      stored(specification),
    );
  });

  it("refuses incomplete context when the shared guide is missing", async () => {
    documents([stored(specification)]);
    await expect(loadAuthoringContext(["definition"])).rejects.toMatchObject({
      code: "DOCUMENT_AUTHORING_GUIDE_NOT_FOUND",
    });
  });

  it("refuses incomplete context when a type-specific style guide is missing", async () => {
    documents([stored(guide)]);
    await expect(loadAuthoringContext(["definition"])).rejects.toMatchObject({
      code: "DOCUMENT_SPECIFICATION_NOT_FOUND",
    });
  });

  it.each([guide, specification])(
    "rejects corrupted reference content: $title",
    async (document) => {
      documents(
        [guide, specification].map((row) => ({
          ...stored(row),
          ...(row.id === document.id ? { contentSha256: "0".repeat(64) } : {}),
        })),
      );
      await expect(loadAuthoringContext(["definition"])).rejects.toMatchObject({
        code: "DOCUMENT_INTEGRITY_FAILURE",
      });
    },
  );
});
