# PRD-005: Anchored document comments

Status: proposed

Prepared: 2026-08-26

## 1. Summary

NucleusB documents will support comments attached to a selected range of rendered MyST content. A user selects text in the document preview, chooses **Comment**, writes a comment, and sees the commented range highlighted with the comment in a side panel.

Comments are owned by exactly one document and never exist independently of it. They follow the document's lifecycle and are removed when the document is deleted. A comment records the revision and source range on which it was created, plus redundant textual and structural evidence that allows NucleusB to relocate it as later revisions insert, remove, or rewrite content.

Anchoring is deliberately conservative. NucleusB will first transform the range through each saved revision, then verify or recover it using the selected quote, nearby source text, and the surrounding MyST structure. If there is no unique, sufficiently confident match, the comment becomes **ambiguous** or **orphaned** and is shown in an “Unanchored comments” section. It must never silently jump to plausible but unrelated text.

Comment disposition and anchor health are separate concepts:

- disposition: `open`, `resolved`, or `ignored`;
- anchor health: `attached`, `ambiguous`, or `orphaned`.

Thus an open comment can lose its anchor, and a resolved comment can remain visibly attached to its text.

## 2. Context

PRD-004 establishes that:

- the current MyST source is canonical;
- every successful save creates a numbered immutable revision;
- old revisions can be reconstructed exactly;
- saved content is a linear history even when stale edits are merged; and
- rendered HTML is not persisted.

Comments build on that model. They belong to the document, not to a single immutable revision. The revision at creation is evidence for relocating an anchor, not a restriction on where the comment can appear.

The current web client renders a MyST AST with `myst-parser` and `myst-to-react`. The preview must be instrumented so a browser selection can be mapped back to a contiguous range in canonical MyST source. DOM paths and rendered HTML are not stable identifiers and must not be persisted as the authoritative anchor.

## 3. Goals

1. Let a user select a chunk of text in the MyST preview and create a comment on it.
2. Keep comments attached through ordinary edits such as insertions before the range, small edits inside it, paragraph movement, and nearby rewrites.
3. Detect uncertain or impossible relocation instead of displaying a comment on the wrong text.
4. Let users resolve, ignore, reopen, and manually reattach comments.
5. Keep comment ownership, authorization, revision handling, and deletion consistent with documents.
6. Make anchor behavior deterministic, explainable, testable, and independent of browser DOM layout.
7. Preserve enough evidence to improve the reconciliation algorithm later without rewriting existing comments.
8. Support keyboard and non-pointer workflows and avoid using color as the only indication of a comment.

## 4. Non-goals

- Real-time collaborative editing, live cursors, CRDTs, or operational transforms.
- Comment threads, replies, reactions, mentions, notifications, or assignments in the MVP.
- Comments on the title, an entire document, images without textual source, generated footnote numbers, or other preview text that cannot map to a source range.
- Anchoring comments to rendered pixel coordinates or browser DOM paths.
- Showing the historical position of a comment while browsing an old revision in the MVP.
- Automatically changing the document in response to a comment.
- Exporting comments inside the MyST file. Comment export may be added as separate structured metadata.
- Perfect recovery after arbitrary rewrites. Some anchors will require human reattachment.

## 5. Terminology

- **Comment:** A user-authored note owned by one document.
- **Disposition:** The workflow decision for a comment: open, resolved, or ignored.
- **Anchor:** The stored evidence identifying the source range to which a comment refers.
- **Anchor health:** Whether the anchor is attached, ambiguous, or orphaned in the current revision.
- **Source range:** Half-open UTF-16 offsets `[start, end)` in normalized MyST source. Offsets use the JavaScript string convention used by the web and API layers.
- **Exact quote:** The exact canonical source substring covered by the range.
- **Context:** Bounded source immediately before and after the quote.
- **Structural hint:** MyST node/block information that helps distinguish repeated quotes.
- **Reconciliation:** Moving and validating an anchor from one revision to the next.
- **Reattachment:** A user's explicit replacement of an ambiguous or orphaned anchor with a new selection.

## 6. User experience

### 6.1 Creating a comment

On the current document view and the live preview in the editor:

1. The user selects visible text.
2. If the selection maps to one non-empty, contiguous source range, a small **Comment** action appears near the selection and is also available by keyboard.
3. Choosing it highlights the provisional range and opens a comment composer in a side panel. The panel shows a short quote so the user can confirm the target.
4. The user enters 1–10,000 characters and submits.
5. The client sends the comment body, the document revision it rendered, and the complete anchor evidence. The server verifies all evidence against that reconstructed revision before creating the comment.
6. The new comment appears as open and attached.

Selection rules:

- Trim leading/trailing selection whitespace unless doing so would produce an empty range.
- Permit selections across inline formatting and links when they form one contiguous source interval.
- Permit selections across adjacent block nodes only when the source interval is contiguous; the MVP should otherwise ask for a narrower selection.
- Do not allow selection composed only of generated preview content or UI chrome.
- A collapsed caret is not enough to create a comment in the MVP.
- Cap an anchored selection at 20,000 source characters. This does not limit the document size.

If unsaved editor changes exist, a comment may be composed but cannot be submitted until the document is saved. The UI should offer **Save and comment**. This prevents a durable comment from referring to content that exists only in one browser.

### 6.2 Reading comments

- Attached ranges have a visible highlight and a comment indicator. Color is supplemented by an icon, underline, focus style, and accessible name.
- Selecting a highlight focuses its comment; selecting a comment scrolls to and focuses its range.
- Overlapping comment ranges remain individually selectable. The side panel groups comments at the focused location rather than trying to render multiple unreadable highlight colors.
- The default panel shows open comments. Users can include resolved and ignored comments with filters.
- Ambiguous and orphaned comments appear in a clearly labeled **Unanchored comments** section with their last known quote, author, time, disposition, and failure explanation.
- Counts distinguish open attached comments from open unanchored comments so loss of an anchor is not hidden.

### 6.3 Resolving, ignoring, and reopening

- **Resolve** means the feedback was addressed or the conversation is complete.
- **Ignore** means the feedback was intentionally dismissed or will not be acted on.
- Either terminal disposition can be reopened to `open`.
- The action records actor and time. The comment body and original anchor evidence remain intact.
- Resolved and ignored comments are hidden by default but remain queryable and can still be reattached.
- Anchor reconciliation continues for resolved comments. Ignored comments may be skipped as a performance optimization, but must be reconciled before being displayed or reopened.

### 6.4 Reattaching a comment

For an ambiguous or orphaned comment, an authorized user chooses **Reattach**, selects replacement text in the current preview, confirms the old and new quotes, and saves.

Manual reattachment:

- replaces the current working anchor but never overwrites the original anchor evidence;
- records who reattached it, when, the prior anchor health, and the current document revision;
- changes anchor health to attached;
- does not change disposition; and
- is reversible in the audit trail, though the MVP need not expose an “undo” button.

When an anchor is ambiguous, the UI may show up to five candidate excerpts as aids. Choosing a candidate is still an explicit manual reattachment.

## 7. Anchor representation

An anchor uses redundant selectors because no single identifier survives all document edits.

```ts
type CommentDisposition = "open" | "resolved" | "ignored";
type AnchorHealth = "attached" | "ambiguous" | "orphaned";

type CommentAnchorV1 = {
  format: "nucb-comment-anchor";
  version: 1;

  // Exact location in anchorRevision.
  anchorRevision: number;
  startOffset: number;
  endOffset: number;
  startAffinity: "after";
  endAffinity: "before";

  // Verification and recovery evidence from anchorRevision.
  exactSource: string;
  prefixSource: string; // up to 128 UTF-16 code units
  suffixSource: string; // up to 128 UTF-16 code units
  visibleQuote: string;
  blockType: string | null;
  blockPath: number[] | null;
  blockFingerprint: string | null;
};
```

The database also retains an immutable `original_anchor` captured at creation and a mutable `current_anchor` that advances with the document. `current_anchor.anchorRevision` is the revision against which its offsets and evidence were last verified.

Selector roles:

1. **Revision and offsets** provide an exact starting point and allow deterministic transformation through known edits.
2. **Exact source quote** verifies that the transformed range still represents the expected text and finds unique moved text.
3. **Prefix and suffix** disambiguate repeated quotes and survive movement better than absolute positions.
4. **Visible quote** supports user confirmation and can help when MyST markup changes but visible wording does not.
5. **Structural hint** identifies the containing heading, paragraph, list item, directive, or code block and its approximate AST path.
6. **Block fingerprint** hashes a normalized form of the containing block. It is a hint, not identity.

`blockPath` is never trusted on its own: inserting a preceding paragraph changes it. DOM node identifiers, React keys, generated HTML, CSS selectors, scroll coordinates, and line numbers are not persisted as authoritative selectors.

Offsets are half-open and use UTF-16 explicitly so browsers, TypeScript, and the API agree for emoji and other non-BMP text. Newlines are normalized to LF before offsets are calculated, as required by PRD-004.

Boundary affinity is fixed in v1: text inserted exactly at the start or end boundary is outside the comment; text inserted strictly inside the range is inside it. The versioned anchor format permits different behavior later.

## 8. Mapping a preview selection to source

The preview renderer must expose source-position metadata derived from the MyST AST on rendered text-bearing nodes. A client-side selection adapter will:

1. Confirm both range endpoints are inside the same document preview.
2. Walk selected rendered text nodes in document order.
3. Map each endpoint through AST source positions and any inline-markup offset map.
4. Produce one canonical source interval.
5. Reparse or inspect the AST to capture the smallest containing block and its structural hints.
6. Extract `exactSource`, bounded context, and `visibleQuote` from the same rendered revision.

The adapter belongs behind a NucleusB-owned interface so replacing the MyST renderer does not change stored anchors:

```ts
interface CommentSelectionAdapter {
  selectionToAnchor(input: {
    source: string;
    revision: number;
    selection: Selection;
  }): CommentAnchorV1 | UnsupportedSelection;

  anchorToDomRange(input: {
    source: string;
    anchor: CommentAnchorV1;
    previewRoot: HTMLElement;
  }): Range | null;
}
```

Before implementation, complete a focused spike against the locked `myst-parser` and `myst-to-react` versions to verify source positions for plain text, emphasis, links, inline code, headings, lists, directives, roles, footnotes, math, and code blocks. For constructs without a reliable bidirectional mapping, disable commenting and explain why rather than guessing.

## 9. Reconciliation across revisions

Reconciliation runs in revision order. It never skips directly from an old anchor to current when intermediate revisions are available. A successful result becomes the evidence used for the next revision, while `original_anchor` remains unchanged.

For every transition from revision N to N + 1:

### 9.1 Phase A: deterministic range transformation

Create an ephemeral character-level edit map for changed regions between the exact reconstructed sources. The persisted revision patch remains the line-oriented format from PRD-004; comment anchoring does not change that storage contract.

- Edits wholly before the anchor shift both endpoints.
- Edits wholly after it leave the anchor unchanged.
- Insertions strictly inside expand the range.
- Deletions inside shrink the range around surviving text.
- Insertions at a boundary follow the stored affinity and stay outside.
- A move is initially seen as delete plus insert and is handled by recovery.
- If an edit overlaps a boundary or replaces all selected text, transformation produces a candidate but not automatic certainty.

### 9.2 Phase B: candidate generation

Generate possible locations using, in order:

1. the transformed range;
2. an exact match for the prior `exactSource` near the transformed location;
3. exact matches elsewhere in the document, to recover moved text;
4. matches for a normalized visible quote within compatible MyST block types; and
5. locality around surviving prefix/suffix context when the selected text itself changed.

Candidate generation must be bounded. Search the new source once and cap stored candidates at five. Candidate excerpts must be escaped before display.

### 9.3 Phase C: scoring and decision

Score candidates using independent signals:

- edit-map continuity and distance from the transformed range;
- exact source equality;
- prefix and suffix similarity;
- visible-text similarity;
- compatible block type, heading ancestry, path proximity, and block fingerprint; and
- whether the candidate overlaps another known transformation of the same old range.

The scoring weights and thresholds are application-owned, versioned, and covered by fixtures. Outcomes are:

- **attached:** one candidate exceeds the attach threshold and leads the runner-up by a required margin;
- **ambiguous:** candidates exist but none is uniquely strong enough; or
- **orphaned:** no plausible candidate exists.

Exact range transformation with unchanged surrounding evidence is high confidence. An exact quote that appears twice without decisive context is ambiguous, not attached. A low-confidence fuzzy text match is never enough by itself.

When attached, update `current_anchor` to the verified new range and evidence, set `last_reconciled_revision`, and store the confidence and algorithm version. When ambiguous or orphaned, preserve the last attached anchor, record the failed target revision and reason, and retain bounded candidates for user assistance.

Once an anchor becomes ambiguous or orphaned, later automatic reconciliation may recover it only when a unique exact-source or strongly contextual match appears. Fuzzy recovery alone cannot silently clear an unanchored state.

### 9.4 Save consistency

Every successful document create, edit, merge, or restore already creates one linear revision. In the same save transaction, reconcile all non-ignored comments from the previous current revision to the new one. Reconciliation failure never blocks the document save; it records ambiguous or orphaned health instead.

Process anchors in one pass over the edit map and reuse parsed source/AST data. Set an operational ceiling of 1,000 non-ignored comments per document for the MVP. If measured save latency is unacceptable, move reconciliation to an idempotent per-revision job in a later change; the API must then expose a temporary `reconciling` state rather than serving stale highlights as current.

## 10. Failure modes and required behavior

| Situation                                                                               | Expected result                                                                                                                             |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Text is inserted before the range                                                       | Shift the range; remain attached.                                                                                                           |
| Text is inserted inside the range                                                       | Expand according to boundary affinity; remain attached if verification succeeds.                                                            |
| Part of the selected text is edited or deleted                                          | Transform/shrink and attach only when context and structure make the target unique; otherwise ambiguous.                                    |
| Entire selected text is replaced in place                                               | Attach to the replacement only when both boundaries/context show a clear local replacement; otherwise ambiguous or orphaned.                |
| Selected paragraph moves unchanged                                                      | Recover by exact quote plus context/structure; attach if unique.                                                                            |
| The same selected quote occurs multiple times                                           | Use context and structure; ambiguous if no candidate clearly wins.                                                                          |
| Selected content is deleted                                                             | Orphan unless a unique moved copy is found. Never attach to an adjacent paragraph merely because it is nearby.                              |
| Parent block is split or merged                                                         | Use transformed endpoints and quote/context; attach if the resulting source range remains coherent, else ambiguous.                         |
| MyST markup changes but visible words remain                                            | Use source transformation and visible quote as corroboration; do not rely on visible quote alone when repeated.                             |
| A directive, role, footnote, math expression, or generated element cannot map to source | Do not allow comment creation on that selection until supported. Existing anchors become ambiguous/orphaned rather than mapped to DOM text. |
| A restore makes old content current again                                               | Reconcile through the restore revision like any replacement; unique original text may recover automatically.                                |
| A stale edit is three-way merged                                                        | Reconcile against the final merged revision, not either user's proposal.                                                                    |
| Parser/renderer upgrade changes AST shapes                                              | Source selectors remain authoritative; structural hints may be recomputed. Compatibility fixtures must pass before upgrade.                 |
| Anchor algorithm changes                                                                | Existing records retain their algorithm version. Reprocessing is an explicit, audited maintenance operation.                                |
| Revision reconstruction fails integrity checks                                          | Do not reconcile; return/log `PATCH_INTEGRITY_FAILURE` as defined by PRD-004 and preserve the last anchor.                                  |
| User comments while viewing a stale revision                                            | Reject with `COMMENT_REVISION_STALE`; refresh and ask the user to reselect in current content.                                              |
| Two users change the same comment state                                                 | Use optimistic concurrency; one succeeds and the other receives `COMMENT_ADVANCED`.                                                         |
| Document is deleted                                                                     | Delete its comments in the same lifecycle transaction; no comments remain independently addressable.                                        |

The UI must explain failure in plain language, for example: “The original text appears in several places” or “The selected text was removed,” rather than expose a numeric confidence score as the explanation.

## 11. Data model

### `document_comments`

| Field                            | Purpose                                                                                                   |
| -------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `id`                             | Comment UUID.                                                                                             |
| `document_id`                    | Required owning 10-character document GUID. Foreign key with `ON DELETE CASCADE`.                         |
| `body`                           | Plain text comment body, 1–10,000 characters.                                                             |
| `disposition`                    | `open`, `resolved`, or `ignored`.                                                                         |
| `disposition_changed_by`         | User who last changed disposition; null while never changed.                                              |
| `disposition_changed_at`         | Time of last disposition change.                                                                          |
| `anchor_health`                  | `attached`, `ambiguous`, or `orphaned`.                                                                   |
| `original_anchor`                | Immutable versioned JSON anchor captured at creation.                                                     |
| `current_anchor`                 | Latest successfully verified versioned JSON anchor.                                                       |
| `last_reconciled_revision`       | Revision represented by `current_anchor`.                                                                 |
| `failed_reconciliation_revision` | Current revision that could not be attached; null when attached.                                          |
| `anchor_failure_code`            | Typed reason such as `QUOTE_NOT_FOUND`, `MULTIPLE_MATCHES`, `RANGE_REPLACED`, or `UNSUPPORTED_STRUCTURE`. |
| `anchor_confidence`              | Internal score for the last attached decision; not a user-facing guarantee.                               |
| `anchor_algorithm_version`       | Version that made the last decision.                                                                      |
| `candidate_anchors`              | At most five bounded candidates for an ambiguous result; empty otherwise.                                 |
| `created_by`, `created_at`       | Author and creation time.                                                                                 |
| `updated_at`                     | Last body, disposition, or anchor change.                                                                 |
| `row_version`                    | Monotonic optimistic-concurrency token.                                                                   |

Relationships:

- Add `comments DocumentComment[]` to `Document`.
- Add authored/disposition/reattachment relations to `User` with explicit relation names.
- A comment has exactly one `document_id`; it is never moved between documents.
- The application must verify that every revision number inside an anchor belongs to the same document.

Constraints and indexes:

- Foreign key `document_id -> documents.id ON DELETE CASCADE`.
- Check valid enum values, non-empty bounded body, positive revision numbers, and non-negative ordered offsets.
- Index `(document_id, disposition, created_at)` for panel queries.
- Index `(document_id, anchor_health)` for unanchored counts.
- Index `(created_by, created_at)` only if needed for moderation/audit queries.

### `document_comment_events`

Append-only audit events prevent useful workflow and anchoring history from being overwritten.

| Field                                | Purpose                                                                                                                                                                |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                 | Event UUID.                                                                                                                                                            |
| `comment_id`                         | Owning comment, cascade-deleted with it.                                                                                                                               |
| `document_id`                        | Denormalized owner for efficient audit queries; must match the comment.                                                                                                |
| `event_type`                         | `created`, `body_edited`, `resolved`, `ignored`, `reopened`, `reattached`, `anchor_ambiguous`, or `anchor_orphaned`. Routine successful shifts need not create events. |
| `from_disposition`, `to_disposition` | Present for workflow changes.                                                                                                                                          |
| `from_anchor`, `to_anchor`           | Present for manual reattachment; bounded JSON.                                                                                                                         |
| `revision_number`                    | Document revision current when the event occurred.                                                                                                                     |
| `actor_id`                           | Null only for system reconciliation events.                                                                                                                            |
| `metadata`                           | Bounded typed details such as failure code; never arbitrary full document content.                                                                                     |
| `created_at`                         | Event time.                                                                                                                                                            |

An event table is preferred to columns alone because users need to understand who dismissed or reattached feedback. It is not a second document revision system.

## 12. Deletion semantics

The current prototype soft-deletes documents using `deleted_at`, so a database cascade alone is insufficient to satisfy comment ownership.

- The document-delete service must delete all `document_comments` (and their cascading events) in the same transaction that marks the document deleted.
- A later physical purge is still protected by `ON DELETE CASCADE`.
- Restoring a soft-deleted document, if such a feature is later added, does not restore its comments.
- Comment endpoints must also require `documents.deleted_at IS NULL`, preventing access during any transactional edge case.
- Deleting an individual comment is not required in the MVP. Ignoring handles dismissal while preserving accountability. A future administrative erasure operation must delete its events as well.

## 13. API requirements

Schemas live in `@nucb/contracts`. All endpoints inherit document read/write authorization.

```text
GET    /api/v1/documents/:id/comments?disposition=open&anchorHealth=&cursor=&limit=
POST   /api/v1/documents/:id/comments
PATCH  /api/v1/documents/:id/comments/:commentId
POST   /api/v1/documents/:id/comments/:commentId/resolve
POST   /api/v1/documents/:id/comments/:commentId/ignore
POST   /api/v1/documents/:id/comments/:commentId/reopen
POST   /api/v1/documents/:id/comments/:commentId/reattach
```

Creation request:

```ts
type CreateCommentInput = {
  body: string;
  baseRevision: number;
  anchor: CommentAnchorV1;
};
```

The server reconstructs `baseRevision` if necessary, but creation succeeds only when it is still the current revision. It validates offsets, exact source, bounded context, structure, document ownership, content limits, and anchor format. Client-provided confidence or health is ignored.

Mutation requests include `rowVersion`. State transitions are idempotent when the requested state is already current, but stale conflicting mutations return `409 COMMENT_ADVANCED` with current metadata.

Reattachment request:

```ts
type ReattachCommentInput = {
  baseRevision: number;
  rowVersion: number;
  anchor: CommentAnchorV1;
};
```

Responses return comment metadata, current anchor, a safe excerpt, author display information, disposition, anchor health/reason, row version, and permitted actions. Do not return complete document content or internal candidate scores in comment-list responses.

Typed problem codes include:

- `COMMENT_NOT_FOUND`;
- `COMMENT_REVISION_STALE`;
- `COMMENT_ADVANCED`;
- `INVALID_COMMENT_ANCHOR`;
- `UNSUPPORTED_COMMENT_SELECTION`;
- `COMMENT_LIMIT_REACHED`;
- ordinary document/revision integrity and authorization codes.

## 14. Authorization and editing policy

Use the same document read permission for reading comments. Use document contribution/edit permission for creating comments, changing disposition, and reattaching. Until the product has a more detailed role model:

- an author may edit their own comment body;
- document editors may resolve, ignore, reopen, or reattach any comment;
- body edits by other users are not allowed;
- administrators may act through future moderation policy; and
- every accepted mutation records the authenticated user.

Comments cannot be anonymous. API responses must not reveal whether a comment exists when the caller cannot read its document.

## 15. Security, privacy, and reliability

- Store comment bodies as plain text in the MVP. Render with escaped text and linkification only if it is performed safely.
- Validate anchor size and body size before parsing or searching.
- Never trust client offsets, quotes, revision numbers, block paths, health, or ownership without server verification.
- Bound fuzzy work, candidate count, context length, metadata, and comment count to prevent pathological save cost.
- Do not log comment bodies, selected source, context, or candidate excerpts by default.
- Escape selected quotes and candidate excerpts in every UI.
- Reconciliation is deterministic for a given algorithm version and pair of source revisions.
- A reconciliation bug must be repairable by replaying anchors from `original_anchor` through revision history with a selected algorithm version; reprocessing is audited and must not run implicitly during a deployment.

## 16. Accessibility

- Provide a keyboard command and visible toolbar alternative to the floating Comment action.
- Keep focus in the composer when it opens and return focus to the selected range when it closes.
- Give every highlighted range an accessible label such as “2 open comments on selected text.”
- Do not communicate open/resolved/ignored or anchor health by color alone.
- Side-panel items and highlights must support bidirectional keyboard navigation.
- Announce creation, disposition changes, failed anchoring, and successful reattachment through an appropriate live region.
- Preserve the native ability to copy selected preview text.

## 17. Performance and observability

- Fetch comments separately from document content so ordinary document reads remain small and cacheable.
- Paginate comment metadata, but return enough attached anchors for the visible document; for the MVP, the 1,000-comment ceiling allows one anchor-only request followed by paginated bodies if needed.
- Reuse the revision edit map and parsed AST for every comment during a save.
- Avoid parsing the document once per comment.
- Measure comment count per document, reconciliation duration, attached/ambiguous/orphaned outcomes, manual reattachments, stale creation attempts, and algorithm version.
- Alert on reconciliation exceptions and sudden increases in orphan rate. Logs contain IDs and codes, not comment/source content.

Initial service targets under the existing 2 MB document limit:

- comment create/state mutation p95 under 300 ms excluding network latency;
- added document-save reconciliation p95 under 500 ms for 200 active comments;
- comment panel usable within 500 ms after the document is visible.

These are engineering targets to validate with representative fixtures, not acceptance guarantees for every maximum-size document.

## 18. Testing

### Unit

- Preview selections map to exact source offsets for supported MyST constructs, Unicode, emoji, and LF normalization.
- DOM rendering from an attached anchor returns the intended visible range.
- Insert-before, insert-inside, delete-inside, replace, move, split, merge, and boundary-affinity fixtures.
- Unique repeated-quote disambiguation using prefix/suffix and structure.
- Repeated quote without decisive context becomes ambiguous.
- Deleted text becomes orphaned and does not drift to an adjacent range.
- Visible-text match with changed markup is corroborating but not independently authoritative.
- Algorithm-version fixtures remain deterministic.
- Invalid JSON anchors, offsets, evidence, sizes, and cross-document revisions are rejected.

### API/database integration

- Creating a comment verifies its current revision and exact quote.
- A stale creation returns `COMMENT_REVISION_STALE` and writes nothing.
- Every comment belongs to exactly one existing document.
- Document save updates or marks every applicable anchor in the same transaction.
- Save succeeds while a failed match records ambiguous/orphaned health.
- Resolve, ignore, and reopen are audited and honor optimistic concurrency.
- Manual reattachment preserves original evidence and disposition.
- Soft document deletion removes comments and events transactionally.
- Hard document deletion cascades comments.
- Unauthorized callers cannot infer comment existence.

### Browser

- Pointer and keyboard users select preview text and open the composer.
- Unsupported/generated selections produce a useful explanation.
- Unsaved editor content uses Save and comment.
- Highlight-to-panel and panel-to-highlight navigation works.
- Overlapping highlights remain selectable.
- Filters expose resolved, ignored, ambiguous, and orphaned comments.
- Ambiguous candidates require explicit confirmation.
- Reattachment updates the highlight and preserves comment disposition.
- Screen-reader labels and focus transitions work without relying on color.

### Property and regression tests

- Generate random edit sequences and assert attached offsets remain valid and never exceed content bounds.
- Replay the same anchor/revision sequence twice and obtain the same result.
- A candidate below threshold never becomes attached.
- Corpus fixtures from real MyST documents survive parser/renderer and reconciliation dependency upgrades.

## 19. Acceptance criteria

1. A user can select supported rendered MyST text, create a comment, and navigate between its highlight and panel item.
2. The server verifies that the anchor exactly describes the current saved revision.
3. Insertions and non-destructive nearby edits retain the correct anchor in defined fixtures.
4. Moves and modest rewrites recover only when evidence identifies a unique high-confidence target.
5. Uncertain matching becomes ambiguous or orphaned and never silently attaches to an unrelated passage.
6. Users can find every open unanchored comment and manually reattach it.
7. Open, resolved, and ignored are distinct, audited dispositions and can be reopened.
8. Disposition remains independent of anchor health.
9. Stale selections and concurrent comment mutations do not silently overwrite state.
10. Soft and hard document deletion leave no independently stored comments.
11. The feature is keyboard operable, screen-reader labeled, and does not depend on color alone.
12. Automated tests cover MyST source mapping, revision reconciliation, failure modes, ownership, deletion, security, and accessibility.

## 20. Implementation sequence

1. Spike and fixture-test bidirectional source mapping in the current MyST parser/renderer.
2. Define versioned anchor and comment contracts plus validation.
3. Add comment, audit-event, ownership, indexes, and cascade schema.
4. Implement comment CRUD/state APIs and server-side anchor verification.
5. Implement deterministic edit mapping and conservative reconciliation with fixture tests.
6. Invoke reconciliation from all document revision paths: create is vacuous; edit, merge, and restore transform anchors.
7. Build preview selection, composer, highlights, side panel, filters, and keyboard behavior.
8. Build ambiguous/orphaned views and manual reattachment.
9. Add deletion lifecycle enforcement, authorization, observability, and performance bounds.
10. Complete integration, browser, property, accessibility, and parser-upgrade regression tests.

## 21. Product decisions captured

- Comments belong to documents, not revisions, but anchors cite revisions.
- Canonical anchors refer to normalized MyST source, not rendered DOM.
- Anchors combine offsets, exact quote, bounded context, visible quote, and structural hints.
- Reconciliation is stepwise across the linear revision history.
- The system favors an unanchored comment over a confidently displayed wrong attachment.
- Ambiguous and orphaned are anchor-health states, not comment dispositions.
- Resolve and ignore have different meanings; either can be reopened.
- Manual reattachment preserves the original anchor and disposition.
- Comments can only be created against saved current content.
- Comment bodies are plain text and comments are not threaded in the MVP.
- Soft document deletion explicitly deletes comments; hard deletion is protected by database cascade.

## 22. Follow-up decisions outside this MVP

- Threaded replies and whether a thread has one shared anchor.
- Mentions, notifications, assignments, due dates, and moderation.
- Point comments at a caret and comments on non-text media or document titles.
- Historical comment placement when browsing old revisions.
- Structured comment export/import alongside open MyST documents.
- An asynchronous reconciliation worker if measured synchronous save cost requires it.
- Administrative comment deletion, retention, and legal erasure policy.
