import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma, documentGuid, draftGuid, proposalGuid } from "@nucb/database";
import type {
  SummaryPage,
  WorkSummary,
  PublicationSummary,
  DiscussionSummary,
} from "@nucb/contracts";
import { buildApp } from "../src/app.js";

const integration = describe.runIf(process.env.RUN_INTEGRATION === "1");
integration("Work First summaries", () => {
  const app = buildApp();
  const users = [randomUUID(), randomUUID(), randomUUID()];
  const tokens = users.map(() => randomUUID());
  const headers = (index = 0) => ({ cookie: `nucb_session=${tokens[index]}` });
  const docs: string[] = [];
  const drafts: string[] = [];
  const prefix = `Home-${randomUUID()}`;
  const oldTime = new Date("2020-01-01T00:00:00Z");
  const newTime = new Date("2020-02-01T00:00:00Z");
  beforeAll(async () => {
    for (const [i, id] of users.entries()) {
      await prisma.user.create({
        data: {
          id,
          displayName: `Home user ${i}`,
          email: `${id}@home.test`,
          passwordHash: "test-only",
          emailVerifiedAt: new Date(),
        },
      });
      await prisma.webSession.create({
        data: {
          userId: id,
          tokenHash: createHash("sha256").update(tokens[i]).digest("hex"),
          expiresAt: new Date(Date.now() + 600000),
        },
      });
    }
  });
  afterAll(async () => {
    await app.close();
    await prisma.draft.deleteMany({ where: { id: { in: drafts } } });
    await prisma.document.deleteMany({ where: { id: { in: docs } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });
  async function document(owner = 0, time = oldTime) {
    const id = documentGuid();
    docs.push(id);
    await prisma.document.create({
      data: {
        isPublic: true,
        id,
        slug: id,
        title: `${prefix} ${docs.length}`,
        documentType: "component",
        createdBy: users[owner],
        createdAt: time,
        updatedAt: time,
      },
    });
    await prisma.documentRevision.create({
      data: {
        documentId: id,
        revisionNumber: 1,
        patch: {},
        parentContentSha256: "",
        contentSha256: "",
        editBaseRevisionNumber: 0,
        createdBy: users[owner],
        createdAt: time,
      },
    });
    return id;
  }
  async function draft(
    options: {
      assigned?: number;
      status?: string;
      reviewStatus?: string;
      candidates?: boolean;
      expiresAt?: Date;
      targets?: Array<{ id: string; operation: string }>;
    } = {},
  ) {
    const id = draftGuid();
    drafts.push(id);
    await prisma.draft.create({
      data: {
        id,
        instructions: "private instructions must not leak",
        assignedTo: users[options.assigned ?? 0],
        createdBy: users[1],
        status: options.status ?? "in_progress",
        reviewStatus: options.reviewStatus,
        previewRevision: options.candidates ? 1 : null,
        expiresAt: options.expiresAt,
        updatedAt: oldTime,
        targets: {
          create: (
            options.targets ?? [{ id: documentGuid(), operation: "create" }]
          ).map((t) => ({
            docGuid: t.id,
            operation: t.operation,
            ...(options.candidates
              ? {
                  candidate: {
                    create: {
                      draftId: id,
                      contentMyst: "# Candidate title\n\nSECRET draft body",
                      contentSha256: "",
                      updatedAt: newTime,
                    },
                  },
                }
              : {}),
          })),
        },
      },
    });
    return id;
  }
  async function get<T>(url: string, user = 0) {
    const response = await app.inject({
      method: "GET",
      url: `/api/v1${url}`,
      headers: headers(user),
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers["cache-control"]).toContain("no-store");
    return response.json<SummaryPage<T>>();
  }
  it("includes candidate-free, mixed and assigned revisions once, separates saves, excludes terminal/expired work and isolates accounts", async () => {
    const target = await document(1);
    const mixed = await draft({
      reviewStatus: "awaiting_review",
      candidates: true,
      targets: [
        { id: target, operation: "update" },
        { id: documentGuid(), operation: "create" },
      ],
    });
    const revision = await draft({
      candidates: true,
      reviewStatus: "approved",
      targets: [{ id: target, operation: "update" }],
    });
    const waiting = await draft();
    const unknown = await draft({
      candidates: true,
      reviewStatus: "future-state",
    });
    const excluded = await Promise.all([
      draft({ status: "committed" }),
      draft({ status: "cancelled" }),
      draft({ expiresAt: oldTime }),
      draft({ assigned: 1 }),
    ]);
    await prisma.documentSavedEdit.create({
      data: {
        documentId: target,
        userId: users[0],
        baseRevision: 1,
        contentMyst: "SECRET saved body",
        updatedAt: new Date("2020-03-01"),
      },
    });
    const page = await get<WorkSummary>("/home/work?limit=100");
    expect(page.items.filter((i) => i.id === mixed)).toHaveLength(1);
    expect(page.items.find((i) => i.id === mixed)).toMatchObject({
      label: "Draft with 2 documents",
      reviewable: true,
    });
    expect(page.items.find((i) => i.id === revision)).toMatchObject({
      label: "Draft revision",
      title: `${prefix} 1`,
    });
    expect(page.items.find((i) => i.id === waiting)).toMatchObject({
      title: "Untitled draft",
      reviewable: false,
      reviewStatus: null,
    });
    expect(page.items.find((i) => i.id === unknown)?.reviewable).toBe(false);
    expect(
      page.items
        .slice(0, 2)
        .map((i) => i.id)
        .sort(),
    ).toEqual([mixed, revision].sort());
    const publication = {
      isPublic: true,
      ownerNames: ["Home user 1"],
      publishedAt: oldTime.toISOString(),
      pendingRevisionCount: 0,
    };
    expect(
      page.items.find((i) => i.kind === "saved-edits")?.savedEdit?.publication,
    ).toEqual(publication);
    expect(
      page.items.find((i) => i.id === revision)?.targets[0].publication,
    ).toEqual(publication);
    expect(
      page.items
        .find((i) => i.id === mixed)
        ?.targets.find((target) => target.operation === "create")?.publication,
    ).toBeUndefined();
    expect(page.items.some((i) => excluded.includes(i.id))).toBe(false);
    expect(JSON.stringify(page)).not.toMatch(/SECRET|private instructions/);
    const other = await get<WorkSummary>("/home/work?limit=100", 2);
    expect(other.items).toEqual([]);
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const part: SummaryPage<WorkSummary> = await get(
        `/home/work?limit=2${cursor ? `&cursor=${cursor}` : ""}`,
      );
      ids.push(...part.items.map((i) => i.id));
      cursor = part.nextCursor;
    } while (cursor);
    expect(ids).toEqual(page.items.map((i) => i.id));
    const recent = await get<WorkSummary>("/home/work?limit=100&order=recent");
    expect(recent.items[0].kind).toBe("saved-edits");
    expect(recent.items.map((item) => item.updatedAt)).toEqual(
      recent.items
        .map((item) => item.updatedAt)
        .sort()
        .reverse(),
    );
    const recentIds: string[] = [];
    cursor = null;
    do {
      const part: SummaryPage<WorkSummary> = await get(
        `/home/work?limit=2&order=recent${cursor ? `&cursor=${cursor}` : ""}`,
      );
      recentIds.push(...part.items.map((item) => item.id));
      cursor = part.nextCursor;
    } while (cursor);
    expect(recentIds).toEqual(recent.items.map((item) => item.id));
    expect(
      (await get<WorkSummary>("/home/work?filter=saved-edits")).items.every(
        (i) => i.kind === "saved-edits",
      ),
    ).toBe(true);
    await prisma.document.update({
      where: { id: target },
      data: { deletedAt: new Date() },
    });
    expect(
      (await get<WorkSummary>("/home/work?limit=100")).items.some(
        (i) => i.id === mixed || i.id === revision || i.kind === "saved-edits",
      ),
    ).toBe(false);
  });
  it("uses actual publication actor, contributor, summary and time, and searches before pagination", async () => {
    const first = await document(0, oldTime);
    const second = await document(1, newTime);
    const proposalId = proposalGuid();
    await prisma.documentChangeProposal.create({
      data: {
        id: proposalId,
        documentId: first,
        baseRevisionNumber: 1,
        baseContentSha256: "",
        proposedContentSha256: "",
        patch: {},
        baseTitle: "Before",
        proposedTitle: "After",
        linesAdded: 1,
        linesDeleted: 0,
        hunkCount: 1,
        createdBy: users[1],
        closedBy: users[2],
        status: "accepted",
      },
    });
    const publicationTime = new Date("2020-04-01");
    await prisma.documentRevision.create({
      data: {
        documentId: first,
        revisionNumber: 2,
        parentRevisionNumber: 1,
        patch: {},
        parentContentSha256: "",
        contentSha256: "changed-source",
        editBaseRevisionNumber: 1,
        createdBy: users[2],
        changeProposalId: proposalId,
        changeSummary: "Recorded summary",
        createdAt: publicationTime,
      },
    });
    await prisma.document.update({
      where: { id: first },
      data: { currentRevisionNumber: 2 },
    });
    await prisma.document.update({
      where: { id: second },
      data: { updatedAt: new Date() },
    });
    const page = await get<PublicationSummary>(
      `/home/publications?q=${prefix}&limit=1`,
    );
    expect(page.items[0]).toMatchObject({
      id: first,
      owner: "Home user 0",
      ownerNames: ["Home user 0"],
      actor: "Home user 2",
      contributor: "Home user 1",
      changeSummary: "Recorded summary",
      publishedAt: publicationTime.toISOString(),
      currentVersion: 2,
    });
    const more = await get<PublicationSummary>(
      `/home/publications?q=${prefix}&limit=1&cursor=${page.nextCursor}`,
    );
    expect(more.items.map((i) => i.id)).toEqual([second]);
    await prisma.documentRevision.create({
      data: {
        documentId: first,
        revisionNumber: 3,
        parentRevisionNumber: 2,
        patch: {},
        parentContentSha256: "changed-source",
        contentSha256: "changed-source",
        editBaseRevisionNumber: 2,
        createdBy: users[0],
        changeSummary: "Change document type",
        createdAt: new Date("2020-05-01"),
      },
    });
    await prisma.document.update({
      where: { id: first },
      data: { currentRevisionNumber: 3, documentType: "definition" },
    });
    expect(
      (await get<PublicationSummary>(`/home/publications?q=${prefix}&limit=1`))
        .items[0],
    ).toMatchObject({
      id: first,
      publishedVersion: 2,
      currentVersion: 3,
      publishedAt: publicationTime.toISOString(),
      actor: "Home user 2",
      changeSummary: "Recorded summary",
    });
    const search = await get<PublicationSummary>(
      `/home/publications?q=${prefix} 3&limit=1`,
    );
    expect(search.items[0].id).toBe(second);
    expect(
      (
        await get<PublicationSummary>(
          `/home/publications?q=${prefix}&scope=mine`,
        )
      ).items.map((i) => i.id),
    ).toEqual([first]);
    expect(
      (
        await get<PublicationSummary>(
          `/home/publications?q=${prefix}&type=document_spec`,
        )
      ).items,
    ).toEqual([]);
    const legacy = await document();
    await prisma.documentRevision.deleteMany({ where: { documentId: legacy } });
    expect(
      (await get<PublicationSummary>(`/home/publications?q=${prefix} 4`))
        .items[0].actor,
    ).toBeNull();
    const invalid = await app.inject({
      method: "GET",
      url: "/api/v1/home/work?cursor=broken",
      headers: headers(),
    });
    expect(invalid.statusCode).toBe(400);
  });
  it("deduplicates personal published discussions, excludes closed/deleted content and deep-links exactly", async () => {
    const mine = await document();
    const theirs = await document(1);
    async function comment(
      docId: string,
      author: number,
      disposition = "open",
    ) {
      return prisma.documentComment.create({
        data: {
          documentId: docId,
          createdBy: users[author],
          body: "**Read** [this](https://example.com)",
          disposition,
          originalAnchor: {},
          currentAnchor: {},
          lastReconciledRevision: 1,
          createdAt: newTime,
        },
      });
    }
    const both = await comment(mine, 0);
    const authored = await comment(theirs, 0);
    const outside = await comment(theirs, 1);
    await comment(mine, 1, "closed");
    const page = await get<DiscussionSummary>("/home/discussions?limit=100");
    expect(page.items.map((i) => i.id).sort()).toEqual(
      [both.id, authored.id].sort(),
    );
    expect(page.items.find((i) => i.id === both.id)).toMatchObject({
      relationship: "On your document",
      close: { rowVersion: both.rowVersion },
      excerpt: "Read this",
      href: `/documents/${mine}#comment-${both.id}`,
    });
    expect(page.items.find((i) => i.id === authored.id)).toMatchObject({
      relationship: "Your comment",
      close: { rowVersion: authored.rowVersion },
    });
    const all = await get<DiscussionSummary>("/home/discussions?scope=all");
    expect(all.items.find((i) => i.id === outside.id)).toBeDefined();
    expect(all.items.find((i) => i.id === outside.id)?.close).toBeUndefined();
    const limited = await get<DiscussionSummary>("/home/discussions?limit=1");
    const rest = await get<DiscussionSummary>(
      `/home/discussions?limit=1&cursor=${limited.nextCursor}`,
    );
    expect(rest.items[0].id).not.toBe(limited.items[0].id);
    await prisma.documentComment.update({
      where: { id: both.id },
      data: { disposition: "closed" },
    });
    expect(
      (await get<DiscussionSummary>("/home/discussions")).items.map(
        (i) => i.id,
      ),
    ).toEqual([authored.id]);
    await prisma.document.update({
      where: { id: theirs },
      data: { deletedAt: new Date() },
    });
    expect((await get<DiscussionSummary>("/home/discussions")).items).toEqual(
      [],
    );
    const unauthenticated = await app.inject({
      method: "GET",
      url: "/api/v1/home/work",
    });
    expect(unauthenticated.statusCode).toBe(401);
  });
  it("includes accessible open draft discussions in the personal feed and skips inherited copies", async () => {
    const existing = await document();
    const newDocument = documentGuid();
    const working = await draft({
      candidates: true,
      targets: [
        { id: existing, operation: "update" },
        { id: newDocument, operation: "create" },
      ],
    });
    const foreign = await draft({
      assigned: 1,
      candidates: true,
      targets: [{ id: existing, operation: "update" }],
    });
    const expired = await draft({
      candidates: true,
      expiresAt: oldTime,
      targets: [{ id: existing, operation: "update" }],
    });
    const committed = await draft({
      candidates: true,
      status: "committed",
      targets: [{ id: existing, operation: "update" }],
    });
    const published = await prisma.documentComment.create({
      data: {
        documentId: existing,
        createdBy: users[0],
        body: "Published feedback",
        originalAnchor: {},
        currentAnchor: {},
        lastReconciledRevision: 1,
        createdAt: newTime,
      },
    });
    async function previewComment(
      draftId: string,
      docGuid = existing,
      options: {
        disposition?: string;
        origin?: string;
        sourceCommentId?: string;
      } = {},
    ) {
      const target = await prisma.draftDocumentTarget.findUniqueOrThrow({
        where: { draftId_docGuid: { draftId, docGuid } },
      });
      return prisma.draftPreviewComment.create({
        data: {
          draftId,
          targetId: target.id,
          createdBy: users[0],
          body: "Draft feedback",
          originalAnchor: {},
          currentAnchor: {},
          lastReconciledRevision: 1,
          feedbackSequence: 1,
          createdAt: newTime,
          ...options,
        },
      });
    }
    const revisionComment = await previewComment(working);
    const newComment = await previewComment(working, newDocument);
    await previewComment(working, existing, { disposition: "closed" });
    await previewComment(working, existing, {
      origin: "inherited",
      sourceCommentId: published.id,
    });
    const foreignComment = await previewComment(foreign);
    await previewComment(expired);
    await previewComment(committed);

    const ids = (page: SummaryPage<DiscussionSummary>) =>
      page.items.map((item) => item.id);
    const page = await get<DiscussionSummary>("/home/discussions?limit=1");
    const rest = await get<DiscussionSummary>(
      `/home/discussions?cursor=${page.nextCursor}`,
    );
    const combined = [...page.items, ...rest.items];
    expect(combined.map((item) => item.id)).toEqual(
      [published.id, revisionComment.id, newComment.id].sort().reverse(),
    );
    expect(combined.find((item) => item.id === newComment.id)).toMatchObject({
      documentTitle: "Candidate title",
      relationship: "On your draft",
      excerpt: "Draft feedback",
      href: `/editorial-drafts/${working}/preview?document=${newDocument}#comment-${newComment.id}`,
    });
    expect(
      ids(
        await get<DiscussionSummary>("/home/discussions?source=draft"),
      ).sort(),
    ).toEqual([revisionComment.id, newComment.id].sort());
    expect(
      ids(await get<DiscussionSummary>("/home/discussions?source=draft", 1)),
    ).toEqual([foreignComment.id]);
    expect(
      ids(await get<DiscussionSummary>("/home/discussions?scope=all")),
    ).toContain(published.id);
    expect(
      ids(
        await get<DiscussionSummary>(
          "/home/discussions?scope=all&source=draft",
        ),
      ),
    ).toEqual([]);
    await prisma.document.update({
      where: { id: existing },
      data: { deletedAt: new Date() },
    });
    expect(
      ids(await get<DiscussionSummary>("/home/discussions?source=draft")),
    ).toEqual([newComment.id]);
  });
  it("searches beyond 100 published rows before limiting and continues the complete library", async () => {
    const batch = Array.from({ length: 105 }, (_, index) => ({
      id: documentGuid(),
      slug: `home-batch-${randomUUID()}`,
      title: `${prefix} backlog ${String(index).padStart(3, "0")}`,
      documentType: "component" as const,
      createdBy: users[0],
    }));
    docs.push(...batch.map((d) => d.id));
    await prisma.document.createMany({ data: batch });
    const first = await get<PublicationSummary>(
      `/home/publications?order=library&q=${prefix} backlog&limit=100`,
    );
    expect(first.items).toHaveLength(100);
    const rest = await get<PublicationSummary>(
      `/home/publications?order=library&q=${prefix} backlog&limit=100&cursor=${first.nextCursor}`,
    );
    expect(rest.items).toHaveLength(5);
    expect(new Set([...first.items, ...rest.items].map((i) => i.id)).size).toBe(
      105,
    );
    const lastTitle = rest.items[4].title;
    expect(
      (
        await get<PublicationSummary>(
          `/home/publications?q=${encodeURIComponent(lastTitle)}&limit=1`,
        )
      ).items[0].title,
    ).toBe(lastTitle);
  });
  it("marks publications with only the current user's saved edits and clears the flag when discarded", async () => {
    const id = await document();
    const query = encodeURIComponent(`${prefix} ${docs.length}`);
    const saved = await prisma.documentSavedEdit.create({
      data: {
        documentId: id,
        userId: users[0],
        baseRevision: 1,
        contentMyst: "SECRET unpublished content",
      },
    });
    for (const order of ["recent", "library"]) {
      const path = `/home/publications?q=${query}&order=${order}&limit=100`;
      const own = await get<PublicationSummary>(path);
      expect(own.items.find((item) => item.id === id)?.hasSavedEdits).toBe(
        true,
      );
      expect(JSON.stringify(own)).not.toContain("SECRET");
      const other = await get<PublicationSummary>(path, 1);
      expect(other.items.find((item) => item.id === id)?.hasSavedEdits).toBe(
        false,
      );
    }
    const visibility = await app.inject({
      method: "PATCH",
      url: `/api/v1/documents/${id}/visibility`,
      headers: headers(),
      payload: { isPublic: false },
    });
    expect(visibility.statusCode, visibility.body).toBe(200);
    const search = `/home/publications?q=${query}&limit=100`;
    expect((await get<PublicationSummary>(search)).items).toContainEqual(
      expect.objectContaining({ id, isPublic: false }),
    );
    expect((await get<PublicationSummary>(search, 1)).items).not.toContainEqual(
      expect.objectContaining({ id }),
    );
    const work = await get<WorkSummary>("/home/work?filter=saved-edits");
    expect(work.items).toContainEqual(
      expect.objectContaining({
        savedEdit: expect.objectContaining({
          id: saved.id,
          publication: expect.objectContaining({ isPublic: false }),
        }),
      }),
    );
    await prisma.documentSavedEdit.delete({ where: { id: saved.id } });
    const after = await get<PublicationSummary>(
      `/home/publications?q=${query}&limit=100`,
    );
    expect(after.items.find((item) => item.id === id)?.hasSavedEdits).toBe(
      false,
    );
  });
});
