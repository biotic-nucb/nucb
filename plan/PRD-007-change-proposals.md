# PRD-007: Change proposals and collision-aware review

Status: proposed\
Prepared: 2026-08-27

## 1. Summary

NucleusB will let an editor submit document changes for review without immediately changing the live document. The existing document editor will retain **Save version** and add **Propose change**. Saving creates a live revision as it does today; proposing creates an open change proposal against the revision the editor loaded.

On the document page, open proposals appear in a new **Proposed changes** panel above **Feedback**. Each proposal is one item in this panel. Selecting **Review** opens a dedicated source-review mode containing the proposal's line-oriented diff. A proposal may contain many disjoint diff hunks. The reviewer moves among those hunks, accepting, rejecting, or directly editing each one. There is deliberately no **Accept all** or **Reject all** action.

Nothing becomes live while individual hunks are being reviewed. NucleusB maintains an autosaved review draft. After every hunk has been reviewed and every collision resolved, the document owner explicitly publishes the reviewed result. Publishing creates one ordinary immutable document revision.

Collisions are a first-class part of this design. A proposal is based on an immutable historical revision, while the document may continue changing before or during review. NucleusB will rebase non-overlapping proposal changes onto the current document, identify overlapping changes as structured collisions, and require an explicit choice or edit for each collision. It will never silently overwrite intervening work or persist textual conflict markers.

## 2. Context

PRD-004 establishes the document history and merge model on which this feature depends:

- the current document is the only complete authoritative document body;
- every live change creates an immutable numbered revision;
- each revision stores a reversible line-oriented patch;
- historical revisions can be reconstructed exactly;
- stale saves use three-way merge; and
- overlapping edits require explicit resolution.

PRD-005 establishes a **Feedback** comments panel and reconciles comment anchors only when the live document advances.

Change proposals add a reviewable state between editing and publishing. They are not document revisions and do not advance `current_revision_number`. An open proposal must remain reconstructable even after many newer revisions have been published.

The current editor uses MyST Markdown source as canonical content and renders a live MyST preview. It is exposed through a shared editor boundary, but its present textarea does not provide the range decorations, stable change navigation, or inline controls needed by review mode. Review mode may use a separate diff-capable source editor while preserving the existing editor boundary.

## 3. Goals

1. Let an editor propose a title and/or MyST Markdown change without changing the live document.
2. Keep the document owner in control of every proposed change that becomes live.
3. Present one proposal per sidebar item and let the reviewer navigate its contiguous diff hunks.
4. Require every proposal hunk to be accepted, rejected, or edited before completion.
5. Let the reviewer type directly in the review result instead of requiring a separate edit dialog.
6. Autosave review progress so a long review survives navigation, refresh, and a later return.
7. Rebase proposals cleanly when the document has changed in non-overlapping regions.
8. Make overlapping changes visible and require explicit collision resolution.
9. Recheck for new collisions when the document advances during an active review.
10. Publish the final reviewed result as exactly one normal document revision with complete authorship and proposal provenance.
11. Reuse the patch, hashing, normalization, reconstruction, and merge rules from PRD-004.

## 4. Non-goals

- Real-time coauthoring, live cursors, CRDTs, or operational transforms.
- Proposal comments, threaded discussion, approvals by multiple reviewers, voting, or quorum rules.
- A proposal-wide **Accept all** or **Reject all** action.
- Rendered MyST red/green differencing in the MVP.
- Semantic or MyST-AST-aware merging in the MVP.
- Applying only part of a proposal as several live revisions; one completed review creates at most one revision.
- Multiple simultaneous review drafts for the same proposal.
- Email, notifications, assignments, agent MCP tools, or task orchestration. Later agent work may create proposals through the same application service and authorization model.
- Editing the original submitted proposal after submission. Reviewer edits belong to the review draft and are preserved in the audit trail.
- Automatically resolving a collision using last-write-wins or another content-destructive policy.

## 5. Terminology

- **Proposal:** A submitted title/content change against one immutable document revision.
- **Proposal base:** The document revision from which the proposer began editing.
- **Proposed result:** The exact title and content obtained by applying the proposal patch to its base.
- **Hunk:** One contiguous group of added and/or removed source lines, including bounded unchanged context for display.
- **Proposal hunk:** A hunk created from the difference between the proposal base and proposed result. It has a stable ID within the proposal.
- **Current document:** The latest published document revision.
- **Review base:** The current document revision against which a review draft was most recently prepared.
- **Review draft:** The autosaved, unpublished title and content that reflect the reviewer's decisions and edits.
- **Disposition:** The reviewer's decision for a proposal hunk: `pending`, `accepted`, `rejected`, `edited`, or `already_present`.
- **Collision:** A region where the proposal and the current document changed overlapping base content incompatibly, including modify/modify, delete/modify, and competing insertions.
- **Rebase:** Replaying proposal intent onto a newer current revision using a three-way comparison of proposal base, current document, and proposed result.
- **Publish:** Atomically create a live document revision from the completed review result and close the proposal.

## 6. Primary user experience

### 6.1 Creating a proposal

The normal document editor shows both actions:

- **Save version** immediately attempts to create a live revision using PRD-004's stale-save behavior.
- **Propose change** submits the editor's current title and source as a proposal and leaves the live document unchanged.

**Propose change** is enabled only when the title or content differs from the revision loaded into the editor. Selecting it opens a small confirmation form with:

- an optional proposal summary, maximum 500 characters;
- a compact count of title changes, lines added, and lines removed; and
- **Create proposal** and **Cancel**.

On success, NucleusB returns to the document page, confirms that the proposal was created, and shows it in **Proposed changes**. Creating a proposal does not clear or resolve document comments and does not create a history entry.

The client submits complete proposed title/content plus `baseRevision`. As with ordinary saves, the backend creates the trusted persisted patch. A client-generated patch is never accepted as authoritative.

### 6.2 Proposed changes panel

If a document has open proposals, its document page displays **Proposed changes** above **Feedback**. The panel shows one row/card per proposal, not one row per hunk.

Each item includes:

- proposal summary, with a safe fallback such as “Untitled proposal”;
- proposer and submission time;
- total hunk count and remaining-review count when a draft exists;
- whether the proposal is based on the current or an older revision;
- a collision warning if the most recent rebase found collisions; and
- a single primary **Review** or **Continue review** action.

Open proposals are ordered by oldest first by default so older work does not remain hidden indefinitely. The panel may collapse after a reasonable number of items, but its open count remains visible.

Closed proposals do not appear in the default document sidebar. They remain available through proposal history or a filter added with the history UI.

### 6.3 Entering review mode

Review uses a dedicated linkable route:

```text
/documents/:documentId/proposals/:proposalId/review
```

Opening review mode reconstructs the proposal base and proposed result, compares them with the current document, and prepares or resumes an autosaved review draft.

The default view is a unified MyST Markdown source diff. It shows the complete working document with unchanged regions collapsible. Proposed removals use red styling and a `−` marker; proposed additions use green styling and a `+` marker. Color is never the only indication.

Each pending, non-colliding proposal hunk has nearby **Accept** and **Reject** controls:

- **Accept** keeps the proposed version of that hunk in the review draft.
- **Reject** restores/keeps the current-document version of that hunk in the review draft.
- Typing within a hunk changes its disposition to **Edited** and keeps the reviewer's result.

The draft initially displays the proposed result rebased over all non-overlapping current changes, but every original proposal hunk remains `pending` until reviewed. Merely seeing the proposed text in the draft does not accept it.

There are no proposal-wide accept/reject controls. Completing the review requires addressing each hunk.

### 6.4 Review navigator

While review mode is active, the right sidebar becomes a review navigator rather than showing the ordinary proposal and feedback panels. It contains:

- proposal summary and proposer;
- progress such as “3 of 7 changes reviewed”;
- **Previous change** and **Next change**;
- a compact ordered list of hunk summaries;
- a status icon/text for pending, accepted, rejected, edited, already present, or collision;
- a **Preview result** toggle; and
- the final completion action when eligible.

Selecting a hunk in the navigator scrolls to it and moves editor focus to its first changed line. After accepting or rejecting a hunk, focus remains predictable and **Next change** moves to the next pending hunk. Keyboard-accessible equivalents must exist for navigation and decisions.

The browser URL may include the focused hunk ID so refresh and Back/Forward navigation preserve the review location:

```text
/documents/:documentId/proposals/:proposalId/review?hunk=:hunkId
```

### 6.5 Direct editing

Review mode is an editor, not a read-only comparison screen. The reviewer may click into the source and type.

Editing behavior:

- An edit that intersects one pending proposal hunk marks that hunk `edited`.
- An edit spanning multiple pending hunks marks each intersected hunk `edited` and shows this clearly in the navigator.
- An edit outside all proposal hunks is allowed and is labeled a **reviewer edit**. It does not automatically resolve any pending hunk.
- Editing a previously accepted or rejected region changes its disposition to `edited` because its result is no longer the unmodified accepted/rejected choice.
- **Restore proposed text** and **Restore current text** are available for the focused hunk so an accidental edit does not trap the reviewer.
- Undo/redo must include accept, reject, restore, and typing operations in one coherent editor history.

The editor integration must preserve hunk identity as text moves. It may not infer hunk dispositions only by regenerating a new line diff after every keystroke, because regenerated hunk boundaries and indexes are not stable identities. The review editor must track source-range decorations through transactions and associate them with the proposal's stored hunk IDs.

If a reviewer makes an edit so broad that hunk ranges can no longer be mapped confidently, NucleusB marks the affected hunks `edited` and requires them to be revisited; it does not silently mark unrelated hunks complete.

### 6.6 MyST preview

The source diff is authoritative for review decisions. **Preview result** shows the rendered MyST output of the current review draft, without red/green markup. This lets the reviewer verify headings, directives, links, math, tables, and other rendered behavior.

The rendered preview does not expose accept/reject controls in the MVP. Returning to source review preserves scroll position and the focused hunk where practical. Invalid MyST is shown as an editor validation error and blocks publishing, but it does not destroy or discard the review draft.

### 6.7 Completing review

The final action is hidden or disabled until:

- no proposal hunk is pending;
- every collision has an explicit resolution;
- the draft is valid MyST and within size limits; and
- the review draft has been autosaved successfully.

If at least one proposal/reviewer change remains, the action is **Publish reviewed changes**. It opens a confirmation showing the resulting title, line counts, and proposal attribution. Publishing creates one normal revision.

If every proposal hunk was rejected and the review result is identical to the current document, the action is **Finish review without changes**. This closes the proposal as `closed_without_changes` and creates no document revision.

Closing or navigating away before completion leaves the proposal open and preserves the review draft. The reviewer can later choose **Continue review**.

## 7. Collision-aware review

### 7.1 Why collisions are expected

A proposal's base is immutable, but the live document is not. Collisions can arise in three places:

1. The document advances after the proposal is created but before review begins.
2. Another proposal or ordinary save is published while this proposal is being reviewed.
3. The document advances between final validation and the publish transaction.

The same rules apply regardless of whether intervening changes came from a human save, restoration, or another accepted proposal.

### 7.2 Initial rebase

When review begins, the backend reconstructs:

- `base`: the proposal's immutable base revision;
- `current`: the latest live document revision; and
- `proposed`: the exact proposal result reconstructed from its patch.

It performs a line-oriented three-way analysis, using the same normalization and merge service as PRD-004.

For each proposal hunk:

- If current did not change the affected base region, the proposal hunk is clean and can be accepted, rejected, or edited.
- If current independently made the exact proposed change, the hunk is labeled `already_present`. It is shown to the reviewer as informational and counts as reviewed; publishing must not duplicate it.
- If current changed only non-overlapping regions, those current changes are included neutrally in the review draft and are not presented as proposal hunks.
- If current changed overlapping base lines differently, the affected region becomes a collision.
- If several nearby proposal/current edits form one inseparable overlapping region, the UI may display one collision region referencing multiple original hunk IDs. Resolving it resolves only the referenced hunks.

The rebase result and its current revision become the review base. No live write occurs.

An unresolved collision initially preserves the current-document text in the working result. The proposed alternative remains visible beside it, but it does not enter the draft unless the reviewer explicitly chooses **Use proposed** or writes a custom resolution. This safe default must not cause the collision to count as resolved.

### 7.3 Collision UI

A collision is displayed inline at the affected source location and is also listed prominently in the review navigator. It shows three clearly labeled values:

- **Original**: the shared content from the proposal base;
- **Current document**: intervening published content; and
- **Proposed change**: the proposal's intended content.

For a collision, generic **Accept** and **Reject** labels are too ambiguous. The actions are:

- **Keep current**;
- **Use proposed**; or
- edit the working result directly to create a combined/custom resolution.

Choosing **Use proposed** is explicit permission to replace the overlapping current region; it is never selected by default. Choosing **Keep current** rejects the proposal's overlapping change. Direct editing records `edited` and retains both sides as inspectable reference until review completes.

Title changes are reviewed as a first-class title hunk. If current and proposal changed the base title differently, the UI presents a title collision with the same **Keep current**, **Use proposed**, or edit behavior.

No Git markers such as `<<<<<<<`, `=======`, or `>>>>>>>` are inserted into stored proposal or document content. Internal placeholders may exist in a transient server response but must never be saved as source.

### 7.4 Document advances during review

An active review does not lock the document. Before publishing—and whenever the client learns that `current_revision_number` advanced—the review draft must be rebased again.

For this second rebase:

- `base` is the review base revision;
- `current` is the new latest document; and
- `proposed` is the current review-draft result.

Non-overlapping new live changes merge into the draft automatically. Existing hunk dispositions remain attached when their tracked regions map unambiguously. Any overlap between new live changes and the draft becomes a new collision and blocks publishing.

A newly introduced collision must be explicitly resolved even if the underlying proposal hunk had previously been accepted or edited. The UI explains that the document changed during review and identifies the newer revision and author where available.

After a successful rebase, the autosaved draft is rewritten as a patch against the new review base, hashes are updated, and `row_version` advances atomically.

### 7.5 Publish-time race

Publishing uses compare-and-swap on `documents.current_revision_number`.

1. Validate that the proposal and draft row versions match those observed by the client.
2. Confirm all hunks and collisions are resolved.
3. Reconstruct and validate the complete review result.
4. If the document is still at the review base, generate a forward revision patch from current to the review result.
5. If the document advanced, perform the second rebase described above.
6. If that rebase is clean, retry the guarded transaction against the newly observed current revision up to two times.
7. If it introduces collisions, return structured collision data and keep the proposal/draft open.
8. Atomically insert the document revision, update the current document, record proposal provenance, close the proposal as `applied`, and commit.

A proposal can be applied only once. Concurrent publish attempts are serialized by row version and the document revision guard. A losing request receives `409 PROPOSAL_ADVANCED`, `409 DOCUMENT_ADVANCED`, or `409 PROPOSAL_COLLISION`; it never creates a duplicate revision.

### 7.6 Multiple overlapping proposals

Proposals do not merge directly with one another and do not form branches. Each is always evaluated against the live linear document history.

If proposal A and proposal B overlap, publishing A advances the document. Reviewing or publishing B then invokes the ordinary rebase/collision workflow. The UI may warn that another open proposal touches similar lines, but such a warning is advisory and is not used as a lock.

This keeps document history linear and prevents proposal ordering from becoming hidden branch semantics.

## 8. Proposal and review lifecycle

Proposal status values:

- `open`: awaiting or undergoing review;
- `applied`: review produced a published document revision;
- `closed_without_changes`: completed review produced no live change;
- `withdrawn`: proposer withdrew an unreviewed proposal, if authorization permits.

The MVP does not expose a proposal-level rejection shortcut. A reviewer closes a bad proposal by rejecting its hunks during review and selecting **Finish review without changes**. This preserves the deliberate-review product principle.

Allowed transitions:

```text
open -> applied
open -> closed_without_changes
open -> withdrawn
```

Terminal proposals are immutable. The associated review draft and disposition evidence remain available for audit. Reopening or resubmitting creates a new proposal against a newly chosen base rather than mutating history.

## 9. Storage model

### 9.1 `document_change_proposals`

The original submitted proposal is immutable after creation.

| Field                                        | Purpose                                                                                                   |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `id`                                         | Proposal UUID.                                                                                            |
| `document_id`                                | Owning document; cascade-delete with the document.                                                        |
| `base_revision_number`                       | Immutable document revision against which the proposal was created.                                       |
| `base_content_sha256`                        | Verifies reconstruction of the proposal base.                                                             |
| `proposed_content_sha256`                    | Verifies application of the proposal patch.                                                               |
| `patch`                                      | Application-owned reversible line patch from base content to proposed content, including stable hunk IDs. |
| `patch_format_version`                       | Proposal patch schema version, initially 1.                                                               |
| `base_title`, `proposed_title`               | Exact title values for independent title review/merge.                                                    |
| `summary`                                    | Optional proposer-written summary, maximum 500 characters.                                                |
| `lines_added`, `lines_deleted`, `hunk_count` | Precomputed list metadata. `hunk_count` includes a title hunk when the title changed.                     |
| `status`                                     | `open`, `applied`, `closed_without_changes`, or `withdrawn`.                                              |
| `created_by`, `created_at`                   | Proposer and submission time.                                                                             |
| `closed_by`, `closed_at`                     | Actor/time for a terminal transition.                                                                     |
| `applied_revision_number`                    | New live revision when status is `applied`; otherwise null.                                               |
| `row_version`                                | Optimistic concurrency token for lifecycle transitions.                                                   |

Constraints and indexes:

- Index `(document_id, status, created_at)`.
- Positive base/applied revision numbers.
- Required hashes, patch, patch version, hunk count, status, proposer, and timestamp.
- `applied_revision_number` is non-null only for `applied` and unique per document revision.
- Terminal status requires `closed_by` and `closed_at`.
- Application code exposes no method for mutating the original patch, base, proposed title, or original hashes.

Proposal patches use the PRD-004 codec and add stable hunk identifiers to the application-owned envelope. Hunk IDs are opaque and unique within one proposal; they are not line numbers and are never regenerated from array position.

### 9.2 `change_proposal_review_drafts`

At most one durable review draft exists per proposal in the MVP.

| Field                                     | Purpose                                                                                        |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `proposal_id`                             | Primary key and foreign key to the proposal; cascade-delete.                                   |
| `review_base_revision_number`             | Current document revision against which the draft patch applies.                               |
| `review_base_content_sha256`              | Verifies the review base.                                                                      |
| `draft_content_sha256`                    | Verifies the reconstructed draft result.                                                       |
| `draft_patch`                             | Reversible patch from review base content to review-draft content.                             |
| `draft_patch_format_version`              | Versioned application format.                                                                  |
| `review_base_title`, `draft_title`        | Base and working title.                                                                        |
| `hunk_dispositions`                       | Versioned JSON map keyed by original proposal hunk ID.                                         |
| `collision_resolutions`                   | Versioned JSON evidence for collision IDs and their explicit resolution.                       |
| `reviewer_edits`                          | Metadata/ranges identifying edits outside original proposal hunks; not a second content store. |
| `reviewed_by`, `started_at`, `updated_at` | Review ownership and timing.                                                                   |
| `row_version`                             | Optimistic concurrency token for autosave and publish.                                         |

The draft stores a patch, not another full document body. It can always be reconstructed from its immutable review-base revision and verified hashes. Original proposal content and draft content are therefore independently reproducible without adding complete historical snapshots.

`hunk_dispositions`, collision evidence, and reviewer-edit metadata use versioned application-owned schemas and are validated on every write. Content remains authoritative; metadata never substitutes for patch/hash validation.

### 9.3 Revision provenance

Add nullable proposal provenance to `document_revisions`, either through a unique `change_proposal_id` foreign key or a dedicated one-to-one provenance table:

- proposal ID;
- proposer ID;
- reviewer/publisher ID; and
- proposal base revision.

The revision's `created_by` is the reviewer who published the reviewed result. History should also say “Proposed by X” when the revision came from a proposal. Reviewer edits are included in the same revision because the reviewed result is one intentional publication event.

## 10. Content and patch rules

- Normalize UTF-8/newlines exactly as specified by PRD-004 before hashing, differencing, merging, or storing.
- Diff canonical MyST Markdown source, never rendered HTML.
- Treat title as a separate scalar hunk.
- Reject a proposal whose normalized title/content is identical to its base with `NO_CHANGES`.
- Never accept a client-authored stored patch or client-calculated line counts as authoritative.
- Verify the base hash before applying a proposal patch and verify the proposed hash afterward.
- Disable fuzzy patch application. A mismatch is an integrity failure, not a rebase strategy.
- Retain the existing 2 MB normalized document limit.
- Bound the number of hunks and diff/merge computation to protect the service. If a proposal exceeds a safe reviewable hunk limit, reject it with a typed error and ask the proposer to divide the work; choose the exact limit after measurement.

## 11. API requirements

Schemas live in `@nucb/contracts`. Exact URL naming may follow existing route conventions, but the behavior must include:

### Create and list

```text
POST /api/v1/documents/:documentId/proposals
GET  /api/v1/documents/:documentId/proposals?status=open&cursor=&limit=
GET  /api/v1/documents/:documentId/proposals/:proposalId
```

Create input:

```ts
type CreateChangeProposalInput = {
  baseRevision: number;
  title: string;
  contentMyst: string;
  summary?: string;
};
```

Creating against an older valid base is allowed. The proposal preserves the author's original intent; collision analysis happens when review starts. The response includes proposal metadata and stable hunk summaries, not internal database patch details.

### Prepare/resume and autosave review

```text
POST  /api/v1/documents/:documentId/proposals/:proposalId/review
PATCH /api/v1/documents/:documentId/proposals/:proposalId/review
```

Preparing returns a presentation-neutral review model:

- proposal and review-base metadata;
- source-diff lines and stable hunk IDs;
- current dispositions;
- structured collisions with original/current/proposed regions;
- working title/content for the editor;
- validation state; and
- proposal/draft row versions.

Autosave submits complete working title/content, hunk dispositions, collision resolutions, review base revision, and observed row version. The backend validates the state, creates the trusted draft patch, and increments `row_version` atomically.

Autosave should be debounced after typing and immediate after accept/reject/collision actions. The UI visibly distinguishes **Saving review…**, **Review saved**, and **Review not saved**. Navigation warns before discarding unsaved local operations.

### Publish or finish

```text
POST /api/v1/documents/:documentId/proposals/:proposalId/publish
POST /api/v1/documents/:documentId/proposals/:proposalId/finish-without-changes
POST /api/v1/documents/:documentId/proposals/:proposalId/withdraw
```

Publish and finish require observed proposal and draft row versions. The backend, not the client, verifies completion and content equality.

Typed problem codes include:

- `NO_CHANGES`;
- `PROPOSAL_NOT_FOUND`;
- `PROPOSAL_NOT_OPEN`;
- `PROPOSAL_ADVANCED`;
- `PROPOSAL_INCOMPLETE`;
- `PROPOSAL_COLLISION`;
- `REVIEW_DRAFT_NOT_FOUND`;
- `REVIEW_DRAFT_UNSAVED`;
- `DOCUMENT_ADVANCED`;
- `PATCH_INTEGRITY_FAILURE`;
- `INVALID_MYST`; and
- `PROPOSAL_TOO_LARGE`.

Collision responses include base/current/draft revision numbers, structured regions, affected proposal hunk IDs, and enough non-conflicting merged content to resume. They do not expose raw stored patch envelopes.

## 12. Authorization

- Anyone currently authorized to edit a document may create a proposal unless a later role model narrows this permission.
- Only the document owner, or a role explicitly granted document publishing authority, may start/update the durable review draft, resolve collisions, finish, or publish.
- A proposer may withdraw their own still-open proposal only if no review draft has begun. Once review begins, withdrawal requires reviewer authority so active review work cannot disappear unexpectedly.
- Read access to proposals follows document read access, but draft visibility may be restricted to proposer and reviewers if documents later support broader audiences.
- Recheck authorization on every request; opening a review page is not a durable grant.
- Later MCP/agent integrations must call the same proposal application service. They do not receive a bypass to write proposal patches or publish documents.

## 13. Interaction with comments and history

- Creating, opening, editing, rebasing, rejecting, or withdrawing a proposal does not reconcile comment anchors because the live revision has not changed.
- Publishing a reviewed result creates a normal revision. Comment reconciliation then runs once through the resulting revision patch according to PRD-005.
- History shows one revision for the entire published review, with proposer and reviewer attribution.
- The revision comparison UI remains able to compare the applied result with its parent without understanding proposal internals.
- Proposal audit views may link to the applied revision and reconstruct the original proposal and final reviewed result.

## 14. Accessibility and usability

- Do not use red/green alone: include `+`/`−`, labels, icons, and accessible names.
- Accept/reject/collision actions must be keyboard reachable and announced with proposal/hunk context.
- Moving to next/previous change must move both visual focus and screen-reader focus predictably.
- The navigator reports progress through an accessible live region without announcing every autosave keystroke.
- Diff rows preserve source whitespace and do not render source as HTML.
- Focus is not lost when a hunk changes disposition or when a rebase inserts current-document changes.
- On narrow screens, the navigator becomes a drawer or sticky compact bar; hunk actions remain adjacent to the active change.
- Destructive-looking choices such as **Use proposed** in a collision explain that they replace a newer overlapping change.

## 15. Reliability, security, and observability

- Escape all source shown in diffs and collision panels.
- Validate size before reconstruction/diff/merge work.
- Use exact patch application and verify hashes at every boundary.
- Treat proposal/draft corruption as `PATCH_INTEGRITY_FAILURE` and log at high severity without logging full content by default.
- Proposal creation, draft autosave, rebase, and publish each use transactions appropriate to their writes.
- Publishing atomically creates the revision, updates the document, closes the proposal, and records provenance.
- Track proposal creation, time-to-first-review, completion time, hunk dispositions, reviewer edits, rebase count, collision count/type, autosave failures, abandoned reviews, and publish retries. Do not log source text as analytics.
- Retain proposal and review evidence in database backups; an open proposal depends on immutable revision history for reconstruction.

## 16. Editor implementation spike

Before building the full review UI, complete a focused spike behind the shared editor boundary. It must prove that the chosen source editor can:

1. render a unified line diff with multiple disjoint hunks;
2. attach stable IDs and controls to hunks;
3. track hunk ranges through arbitrary typing and line movement;
4. make accept/reject/edit/restore part of coherent undo/redo;
5. scroll and focus a hunk from the right-side navigator;
6. distinguish reviewer edits outside proposal hunks;
7. update the plain working source used by `MystPreview`; and
8. remain usable with a large document and many hunks.

CodeMirror 6's merge facilities are a likely fit because the application is React/TypeScript and needs transaction-mapped decorations, but dependency choice is an implementation decision. The spike must test public APIs and accessibility against the locked dependency version before committing the product to it. The ordinary editor may continue using its current implementation initially; only review mode requires the richer source editor.

## 17. Testing

### Unit

- Create/apply/reverse a multi-hunk proposal patch with stable IDs.
- Reconstruct proposal results from old bases with hash verification.
- Keep hunk IDs stable through serialization and draft autosave.
- Track accepted, rejected, edited, and already-present dispositions.
- Preserve hunk identities/ranges through insertions, deletions, undo, and redo.
- Rebase separated proposal/current changes without losing either.
- Recognize identical overlapping changes as already present.
- Detect modify/modify, delete/modify, competing insertion, and title collisions.
- Rebase a partially reviewed draft onto a newer revision.
- Never output persisted textual conflict markers.

### API/database integration

- Proposal creation does not change the document or create a revision.
- Identical-to-base proposals return `NO_CHANGES`.
- The original proposal patch and hashes cannot be mutated after creation.
- Preparing review at the base revision returns every proposal hunk pending.
- Preparing a stale clean proposal includes intervening live changes neutrally.
- Preparing a stale overlapping proposal returns structured collisions.
- Autosave persists a reversible review-draft patch and increments row version.
- Stale autosave requests cannot overwrite newer review work.
- Publish is refused while any hunk or collision is unresolved.
- Clean publish creates exactly one revision and atomically closes the proposal.
- Finish-without-changes closes the proposal and creates no revision.
- A document advance during review triggers rebase before publish.
- A publish-time collision leaves both document and proposal unchanged/open.
- Concurrent publish requests cannot apply a proposal twice.
- Publishing one overlapping proposal makes the second use collision review.
- Applied revisions record proposer and reviewer provenance.
- Proposal-only activity does not reconcile comments; publish does.

### Browser

- **Propose change** and **Save version** produce different, clearly explained outcomes.
- The proposal form shows summary and computed change counts.
- **Proposed changes** appears above **Feedback** only when appropriate.
- One sidebar item represents one proposal regardless of hunk count.
- **Review** enters source-review mode and focuses the first pending hunk.
- Previous/next and the hunk list scroll and focus correctly.
- Every hunk supports accept, reject, typing, and restore behavior.
- No accept-all or reject-all action exists.
- Review progress survives refresh and later continuation.
- Preview renders the current review result and returns to the focused hunk.
- Invalid MyST blocks publish without losing work.
- Collision labels and choices are unambiguous.
- Publish is unavailable until review is complete and saved.
- A document advance during review produces a clear rebase/collision notice.
- Keyboard-only and screen-reader workflows can complete a review.

## 18. Acceptance criteria

1. The editor offers **Save version** and **Propose change**; proposing does not alter the live document or revision history.
2. Open proposals appear as one item each in **Proposed changes** above **Feedback**.
3. Review mode shows a source diff and a right-side navigator for all proposal hunks.
4. Every hunk can be accepted, rejected, or edited directly, with no accept-all/reject-all control.
5. Review state autosaves and resumes without converting the proposal into a live revision.
6. Rendered MyST preview displays the working result; source mode remains authoritative for decisions.
7. Non-overlapping changes made after proposal creation or during review are preserved automatically.
8. Overlapping changes and title collisions are shown structurally and require **Keep current**, **Use proposed**, or an explicit edit.
9. No collision can silently overwrite live work, and conflict markers are never persisted.
10. Publishing is blocked until every original hunk and collision is resolved.
11. A completed review creates at most one ordinary document revision and closes the proposal atomically.
12. If the completed result equals current, the proposal can close without creating an empty revision.
13. Concurrent autosaves and publishes are protected by row versions and document compare-and-swap.
14. The applied revision records both proposer and reviewer provenance.
15. Automated tests cover clean rebases, all major collision types, mid-review advances, publish races, direct editing, and recovery after refresh.

## 19. Implementation sequence

1. Extend the application-owned patch envelope with stable proposal hunk IDs and add proposal reconstruction/rebase fixtures.
2. Add proposal, review-draft, and revision-provenance schema plus migrations.
3. Add shared contracts and proposal creation/list/detail services and routes.
4. Add **Propose change** to the editor and **Proposed changes** above **Feedback** on the document page.
5. Complete the diff-capable editor spike and lock the review-editor boundary.
6. Implement review preparation, clean rebase, collision responses, and autosaved draft APIs.
7. Build source review, inline controls, direct editing, undo/redo, and the right-side hunk navigator.
8. Add rendered result preview and validation.
9. Implement finish-without-changes and transactional collision-aware publish.
10. Add provenance to history, comment reconciliation integration, accessibility coverage, metrics, and race tests.

## 20. Decisions captured

- A sidebar item represents a proposal; hunks are navigated inside review mode.
- A hunk is a contiguous line-change region with a stable proposal-local ID.
- Review is deliberate: no proposal-wide accept/reject actions.
- Reviewers can type directly; direct edits become part of an autosaved review draft.
- The draft begins as the proposed result rebased over non-overlapping current changes, but all original hunks remain pending until reviewed.
- Source diff is authoritative; rendered MyST shows the working result without rendered red/green differencing in the MVP.
- Proposals and review drafts are stored as verified patches against immutable revisions, not additional full document snapshots.
- Proposal originals are immutable; reviewer edits live in the draft.
- Proposals do not form branches or merge directly with one another.
- Stale proposal and mid-review changes use explicit three-way rebase rules.
- Overlaps require human resolution and never use last-write-wins.
- Publishing produces one linear document revision or, if nothing remains, closes without a revision.
- Later agents use the same proposal service and cannot bypass human review or document publishing authorization.

## 21. Open implementation questions

These do not block the product model, but the implementation spike must settle them before review UI work is estimated:

1. Which diff-capable editor best preserves hunk decorations and accessibility with the current React/MyST stack?
2. What measured document-size and hunk-count thresholds keep rebase and interactive review responsive?
3. How much unchanged context should the server return by default, and when should collapsed regions be fetched or expanded locally?
4. Should the proposal history UI live within document History or use a separate tab after the MVP?

## 22. Dependencies

- PRD-004 document revisions, reconstruction, patch codec, hashing, and three-way merge must be implemented and stable.
- PRD-005 comment reconciliation must treat only published revisions as document changes.
- The review editor spike must succeed before committing to the detailed inline editing implementation.
