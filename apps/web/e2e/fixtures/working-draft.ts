import { expect, type Page } from "@playwright/test";
import type { DraftPreviewCommentData } from "@nucb/contracts";

export const workingDocId = "doc_W2CBT7ATX9";
export const workingDraftId = "draft_KD6W5K1BB5";
export const workingBase = "# My document\n\nPublished text.\n";
export async function mockWorkingDraft(
  page: Page,
  options: {
    documentId?: string;
    content?: string;
    owner?: boolean;
    revision?: number;
    hasWork?: boolean;
    fallback?: boolean;
  } = {},
) {
  const docId = options.documentId ?? workingDocId;
  const state = {
    content: options.content ?? "# My document\n\nOur shared draft.\n",
    published: options.content ?? workingBase,
    revision: options.revision ?? 1,
    workspaceRevision: options.revision ?? 1,
    publishedVersion: 3,
    isPublic: false,
    closed: false,
    discarded: false,
    hasWork: options.hasWork ?? true,
    agentRevising: false,
    lastEditor: "agent",
    ambiguous: false,
    chosen: "",
    failLoad: false,
    failSave: false,
    conflictOnPublish: false,
    failType: false,
    documentType: "component",
    saves: [] as Array<Record<string, unknown>>,
    publications: [] as Array<Record<string, unknown>>,
    comments: [] as DraftPreviewCommentData[],
    commentWrites: [] as Array<Record<string, unknown>>,
  };
  const document = () => ({
    id: docId,
    title: "My document",
    owner: "demoauthor",
    documentType: state.documentType,
    contentMyst: state.published,
    currentVersion: state.publishedVersion,
    canEditDirectly: options.owner !== false,
    isPublic: state.isPublic,
    createdAt: "2026-10-22T12:00:00Z",
    updatedAt: "2026-10-22T12:00:00Z",
  });
  const preview = () => ({
    draftGuid: workingDraftId,
    subject: "My document",
    instructions: "Continue editing",
    status: state.discarded
      ? "cancelled"
      : state.closed
        ? "committed"
        : "in_progress",
    reviewStatus: "saved",
    workspaceRevision: state.workspaceRevision,
    previewRevision: 0,
    approvedRevision: null,
    feedbackSequence: 0,
    expiresAt: null,
    previewedAt: null,
    approvedAt: null,
    readOnly: state.closed,
    agentRevising: state.agentRevising,
    acceptAction: options.owner === false ? "propose" : "publish",
    proposalIds: state.closed ? ["proposal_T8VQN2S4WY"] : [],
    proposals: state.closed
      ? [{ proposalId: "proposal_T8VQN2S4WY", docGuid: docId }]
      : [],
    documents: [
      {
        docGuid: docId,
        operation: "update",
        baseVersion: 3,
        title: "My document",
        contentMyst: state.content,
        baseContentMyst: workingBase,
        contentSha256: "a".repeat(64),
        revision: state.revision,
        etag: `"draft-${state.revision}"`,
        updatedAt: "2026-10-22T12:00:00Z",
        lastEditor: { type: state.lastEditor, userId: null },
        acceptAction: options.owner === false ? "propose" : "publish",
        comments: state.comments,
        commentConflicts: [],
      },
    ],
  });
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace(
      /^.*\/api\/v1(?=\/)/,
      "",
    );
    const method = route.request().method();
    if (path === "/auth/dev/users")
      return route.fulfill({ json: { users: [] } });
    if (path === "/auth/me")
      return route.fulfill({
        json: {
          id: "00000000-0000-4000-8000-000000000001",
          displayName: "demoauthor",
          email: "demoauthor@example.com",
          emailVerified: true,
        },
      });
    if (path === `/documents/${docId}/working-draft`) {
      if (state.failLoad)
        return route.fulfill({
          status: 500,
          json: { detail: "Working draft unavailable" },
        });
      if (method === "POST") {
        const body = route.request().postDataJSON();
        if (state.ambiguous && !body.draftGuid && !state.chosen)
          return route.fulfill({
            status: 409,
            json: {
              code: "WORKING_DRAFT_CHOICE_REQUIRED",
              detail: "Choose the draft to continue. All copies are preserved.",
            },
          });
        state.chosen = body.draftGuid ?? workingDraftId;
        state.hasWork = true;
        return route.fulfill({ json: { draftGuid: state.chosen } });
      }
      return route.fulfill({
        json: {
          hasWork: !state.closed && state.hasWork,
          selectedDraftGuid:
            state.closed || !state.hasWork || (state.ambiguous && !state.chosen)
              ? null
              : workingDraftId,
          items:
            state.closed || !state.hasWork
              ? []
              : [
                  {
                    draftGuid: workingDraftId,
                    title: "My document",
                    targetCount: 1,
                    updatedAt: "2026-10-22T12:00:00Z",
                    agentActive: state.agentRevising,
                    lastEditor: state.lastEditor,
                  },
                ],
          savedEdits: state.ambiguous
            ? {
                id: "00000000-0000-4000-8000-000000000201",
                rowVersion: 1,
                updatedAt: "2026-10-22T12:00:00Z",
              }
            : null,
        },
      });
    }
    if (path === `/documents/${docId}/visibility` && method === "PATCH") {
      state.isPublic = route.request().postDataJSON().isPublic;
      return route.fulfill({ json: { isPublic: state.isPublic } });
    }
    if (path === `/documents/${docId}`) {
      if (method === "PATCH") {
        if (state.failType)
          return route.fulfill({
            status: 409,
            json: { detail: "Reload before changing its type." },
          });
        state.documentType = route.request().postDataJSON().documentType;
        state.publishedVersion++;
      }
      return route.fulfill({ json: document() });
    }
    if (path.endsWith("/owners"))
      return route.fulfill({ json: { owners: [], invitations: [] } });
    const prefix = path.startsWith("/workspace/")
      ? `/workspace/${workingDraftId}`
      : `/editorial-drafts/${workingDraftId}/preview`;
    if (path === prefix || path === `${prefix}/preview`)
      return route.fulfill({ json: preview() });
    if (path === `${prefix}/documents/${docId}/comments` && method === "POST") {
      const body = route.request().postDataJSON();
      expect(state.revision).toBeGreaterThan(0);
      expect(body.baseRevision).toBe(state.revision);
      if (body.anchor) {
        expect(body.anchor.anchorRevision).toBe(state.revision);
        expect(
          state.content.slice(body.anchor.startOffset, body.anchor.endOffset),
        ).toBe(body.anchor.exactSource);
      }
      state.commentWrites.push(body);
      const comment: DraftPreviewCommentData = {
        id: "00000000-0000-4000-8000-000000000301",
        origin: "draft",
        sourceCommentId: null,
        sourceDocumentRevision: null,
        body: body.body,
        originalAnchor: body.anchor,
        currentAnchor: body.anchor,
        safeExcerpt: body.anchor?.visibleQuote ?? "",
        anchorHealth: body.anchor ? "attached" : "unanchored",
        disposition: "open",
        closureReason: null,
        dispositionChangedBy: null,
        dispositionChangedAt: null,
        anchorFailureCode: null,
        reconciledDocumentRevision: state.revision,
        feedbackSequence: 1,
        rowVersion: 1,
        history: {},
        author: {
          id: "00000000-0000-4000-8000-000000000001",
          displayName: "demoauthor",
        },
        createdAt: "2026-10-22T12:00:00Z",
        updatedAt: "2026-10-22T12:00:00Z",
      };
      state.comments.push(comment);
      state.workspaceRevision++;
      return route.fulfill({ json: comment });
    }
    if (path === `${prefix}/documents/${docId}`) {
      const body = route.request().postDataJSON();
      if (state.failSave || body.revision !== state.revision)
        return route.fulfill({
          status: 412,
          json: {
            code: "DRAFT_ADVANCED",
            detail: "Another saved revision arrived. Your text is preserved.",
          },
        });
      state.saves.push(body);
      state.content = body.contentMyst;
      state.revision++;
      state.workspaceRevision++;
      state.lastEditor = "user";
      return route.fulfill({
        json: {
          revision: state.revision,
          workspaceRevision: state.workspaceRevision,
        },
      });
    }
    if (path === `${prefix}/documents/${docId}/merge`)
      return route.fulfill({
        json: {
          contentMyst:
            route.request().postDataJSON().contentMyst + "\nAgent addition.\n",
          revision: state.revision,
        },
      });
    if (path === `${prefix}/save`)
      return route.fulfill({
        json: { workspaceRevision: state.workspaceRevision },
      });
    if (path === `${prefix}/accept`) {
      const body = route.request().postDataJSON();
      state.publications.push(body);
      expect(body.workspaceRevision).toBe(state.workspaceRevision);
      if (state.conflictOnPublish) {
        state.conflictOnPublish = false;
        return route.fulfill({
          status: 409,
          json: {
            code: "PUBLISHED_VERSION_CONFLICT",
            documentId: docId,
            publishedVersion: 4,
            autoMergedContentMyst:
              "# My document\n\n<<<<<<< theirs\nPublished replacement.\n=======\nMy changes.\n>>>>>>> yours\n",
          },
        });
      }
      state.closed = true;
      if (options.owner !== false) {
        state.published = state.content;
        state.publishedVersion++;
      }
      return route.fulfill({
        json: {
          draftGuid: workingDraftId,
          status: "committed",
          proposals: [
            {
              proposalId: "proposal_T8VQN2S4WY",
              docGuid: docId,
              autoAccepted: options.owner !== false,
              status: options.owner === false ? "open" : "accepted",
              autoAcceptError: null,
            },
          ],
        },
      });
    }
    if (path === `${prefix}/discard`) {
      state.closed = true;
      state.discarded = true;
      return route.fulfill({ json: { status: "cancelled" } });
    }
    if (options.fallback) return route.fallback();
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
  return state;
}
