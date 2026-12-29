import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../lib/api.js";
import { publishAllDrafts } from "./PublishAllDrafts.js";

vi.mock("../../lib/api.js", () => ({ api: vi.fn() }));

const request = vi.mocked(api);
const draft = (draftGuid: string) => ({
  id: draftGuid,
  title: draftGuid,
  reviewStatus: "awaiting_review",
  updatedAt: "2026-10-23T12:00:00Z",
});
const preview = (overrides: Record<string, unknown> = {}) => ({
  workspaceRevision: 7,
  readOnly: false,
  agentRevising: false,
  acceptAction: "publish",
  documents: [{ comments: [], commentConflicts: [] }],
  ...overrides,
});

describe("publishing all drafts", () => {
  beforeEach(() => request.mockReset());

  it("includes new and existing documents, deduplicates drafts, and uses current revisions", async () => {
    request.mockImplementation(async (path, options) => {
      if (path === "/home/work?limit=100&filter=drafts&ownedOnly=true")
        return {
          items: [draft("draft_new"), draft("draft_edit")],
          nextCursor: null,
        };
      if (path.endsWith("/preview"))
        return preview({
          workspaceRevision: path.includes("draft_edit") ? 9 : 7,
        });
      if (path.endsWith("/accept")) {
        expect(options?.method).toBe("POST");
        expect(JSON.parse(options!.body as string)).toEqual({
          workspaceRevision: path.includes("draft_edit") ? 9 : 7,
        });
        return { proposals: [{ autoAccepted: true }] };
      }
      throw new Error(`Unexpected request: ${path}`);
    });
    const progress = vi.fn();
    expect(await publishAllDrafts(progress)).toEqual({
      total: 2,
      published: 2,
      issues: [],
    });
    expect(
      request.mock.calls.filter(([path]) => path.endsWith("/accept")),
    ).toHaveLength(2);
    expect(progress.mock.calls).toEqual([
      [0, 2],
      [1, 2],
      [2, 2],
    ]);
  });

  it("leaves unfinished, read-only, non-owned and commented drafts for individual review", async () => {
    const previews = [
      preview({ agentRevising: true }),
      preview({ readOnly: true }),
      preview({ acceptAction: "propose" }),
      preview({ acceptAction: "mixed" }),
      preview({ documents: [{ comments: [], commentConflicts: [{}] }] }),
      preview({
        documents: [
          { comments: [{ disposition: "open" }], commentConflicts: [] },
        ],
      }),
      preview({ documents: [] }),
    ];
    request.mockImplementation(async (path) => {
      if (path === "/home/work?limit=100&filter=drafts&ownedOnly=true")
        return {
          items: previews.map((_, index) => draft(`draft_${index}`)),
          nextCursor: null,
        };

      if (path.endsWith("/preview"))
        return previews[Number(path.split("/")[2].replace("draft_", ""))];
      throw new Error(`Unexpected request: ${path}`);
    });
    const result = await publishAllDrafts(vi.fn());
    expect(result.published).toBe(0);
    expect(result.issues).toHaveLength(7);
    expect(result.issues.map((issue) => issue.message)).toEqual([
      expect.stringContaining("still revising"),
      expect.stringContaining("no longer available"),
      expect.stringContaining("another owner's"),
      expect.stringContaining("another owner's"),
      expect.stringContaining("comment wording"),
      expect.stringContaining("open comments"),
      expect.stringContaining("no documents"),
    ]);
    expect(request.mock.calls.some(([path]) => path.endsWith("/accept"))).toBe(
      false,
    );
  });

  it("continues after a changed draft or unavailable preview and reports partial publication", async () => {
    request.mockImplementation(async (path) => {
      if (path === "/home/work?limit=100&filter=drafts&ownedOnly=true")
        return { items: ["advanced", "unready", "partial", "ok"].map(draft) };

      if (path === "/editorial-drafts/unready/preview")
        throw new Error("Your AI-agent has not submitted a draft yet");
      if (path.endsWith("/preview")) return preview();
      if (path === "/editorial-drafts/advanced/preview/accept")
        throw new Error("The draft changed since you loaded it.");
      if (path === "/editorial-drafts/partial/preview/accept")
        return { proposals: [{ autoAccepted: true }, { autoAccepted: false }] };
      if (path === "/editorial-drafts/ok/preview/accept")
        return { proposals: [{ autoAccepted: true }] };
      throw new Error(`Unexpected request: ${path}`);
    });
    const result = await publishAllDrafts(vi.fn());
    expect(result.total).toBe(4);
    expect(result.published).toBe(2);
    expect(result.issues.map((issue) => issue.draftGuid)).toEqual([
      "advanced",
      "unready",
      "partial",
    ]);
    expect(result.issues[0].message).toContain("changed");
    expect(result.issues[2].message).toContain("resulting proposals");
  });

  it("does not publish anything when discovery fails", async () => {
    request.mockRejectedValue(new Error("Unable to load drafts"));
    await expect(publishAllDrafts(vi.fn())).rejects.toThrow(
      "Unable to load drafts",
    );
    expect(
      request.mock.calls.some(([, options]) => options?.method === "POST"),
    ).toBe(false);
  });

  it("handles an empty collection", async () => {
    request.mockResolvedValue({ items: [] });
    expect(await publishAllDrafts(vi.fn())).toEqual({
      total: 0,
      published: 0,
      issues: [],
    });
  });
});
