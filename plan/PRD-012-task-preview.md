# PRD-012: Task preview and collaborative agent review

Status: proposed

Prepared: 2026-09-15

## 1. Summary

NucleusB will add a preview-and-feedback stage between Task staging and Task
commit. An agent will call `task_preview` after uploading its candidate
documents and assets. The server will validate and normalize the Task's staged
workspace, expose it as a temporary browser-editable preview, and return a URL
that the agent can give to the user.

The user will be able to render the current documents, inspect their source,
compare updates with their bases, edit the temporary documents, and leave
anchored comments. The agent will be able to read the latest source and
comments through Task-scoped HTTP endpoints, revise the work, and call
`task_preview` again. This review loop may repeat without creating a Change
Proposal or changing a live Document.

The final workflow is:

1. call `task_open`;
2. read the Task inputs and style guides;
3. upload candidate documents and assets;
4. call `task_preview`;
5. direct the user to the returned browser preview;
6. read the user's edits and comments and iterate as needed;
7. obtain approval for the exact current preview revision; and
8. call `task_commit`, or call `task_cancel` if the user abandons the Task.

A Task preview is mutable Task state. A Change Proposal is an immutable
submission for human review. A Document is durable versioned history. The
preview feature must preserve those boundaries.

This PRD extends the Task protocol defined by PRD-010 and simplified by
PRD-011. It changes the agent workflow and Task concurrency model described in
those PRDs, but it does not change proposal merge semantics, proposal review,
or the rule that only a human review flow may publish a Document.

The product remains a development prototype. The implementation may replace
the current Task schemas and status handling without compatibility routes or
data migration.

## 2. Problem

The current Task protocol has only two meaningful outcomes after an agent
uploads its work:

- `task_commit` creates Change Proposals and closes the Task; or
- `task_cancel` discards the Task workspace and closes the Task.

This makes the proposal boundary arrive too early. Before commit, the staged
Markdown and assets are visible primarily to the agent through transfer APIs.
The user cannot conveniently render the complete result, edit it, or attach
feedback to exact passages. After commit, the work is already represented as
a formal Change Proposal and the Task is no longer writable.

The gap creates several product problems:

1. **The user cannot inspect the real result before submission.** Chat excerpts
   and agent summaries are not equivalent to the NucleusB renderer with the
   actual assets.
2. **Normal iteration happens across the wrong boundary.** Small corrections
   require premature proposal creation or an out-of-band conversation.
3. **Feedback loses context.** A user cannot anchor a request to selected text
   in the temporary result.
4. **User edits cannot safely flow back to the agent.** There is no shared,
   revisioned source of truth after the agent has produced a candidate.
5. **Concurrent writes can lose work.** A stale local agent copy could
   overwrite a browser edit unless every write is revision-checked.
6. **Asset normalization is deferred until commit.** The user cannot reliably
   inspect the exact canonical document and asset references that would enter
   a proposal.
7. **New-document work may become durable too early.** A temporary preview of
   a create target must not appear as a live Document merely to make it
   renderable.

## 3. Product decision

NucleusB will represent preview as a Task-scoped collaborative workspace. It
will not create a temporary row in the durable `Document` model and it will not
create a hidden or draft Change Proposal.

The existing Task document candidates and staged assets are the foundation of
the workspace. They will gain revision metadata and temporary review state.
Task-specific comments will refer to candidate revisions rather than durable
Document revisions.

The decision has four important consequences:

1. Preview content does not appear in normal document lists, search, history,
   links, feeds, or public asset references.
2. The browser and agent edit the same Task-owned source of truth.
3. Approval binds to one exact Task workspace revision.
4. `task_commit` consumes the approved workspace rather than independently
   rebuilding intent from an older agent upload.

## 4. Product principles

1. **Preview before proposal.** The normal successful Task path includes at
   least one user-visible preview before commit.
2. **One shared workspace.** Browser edits and agent edits operate on the same
   Task candidate rather than on divergent copies.
3. **Never overwrite silently.** Every document write after creation uses
   optimistic concurrency.
4. **Approval is revision-specific.** Changing preview-visible content or
   referenced assets invalidates approval.
5. **MCP remains the control plane.** `task_preview` contains only the Task ID.
   Markdown, comments, assets, credentials, and other file bodies remain in
   HTTP data-plane calls.
6. **Preview is not publication.** Preview creates no Document revision,
   Change Proposal, proposal review draft, or durable asset reference.
7. **Temporary resources are visibly temporary.** The browser must not imply
   that a preview is published or formally proposed.
8. **Multi-document Tasks are reviewed as one snapshot.** The user approves
   the exact set of candidate revisions that the Task will commit.
9. **Errors teach recovery.** Stale writes and incomplete previews return the
   URLs and revision information needed to continue safely.
10. **The server owns normalization.** Asset identity, canonical names,
    reference rewriting, hashes, and validation remain server responsibilities.

## 5. Goals

1. Let an agent create a browser-visible preview without creating a Change
   Proposal or live Document revision.
2. Render the candidate with the exact normalized asset references that would
   be used by commit.
3. Let the assigned user read and edit candidate documents in the browser.
4. Let the user add anchored comments to temporary candidate content.
5. Let the agent retrieve user edits and comments using its existing Task
   bearer and ordinary HTTP.
6. Support repeated agent/user review cycles within one Task.
7. Prevent stale browser or agent writes from overwriting newer work.
8. Bind user approval and commit to the same atomic Task workspace revision.
9. Preserve Task assignment, MCP grant, bearer, proposal, asset, and publication
   security boundaries.
10. Clean up uncommitted preview content and assets when the Task is cancelled
    or expires.

## 6. Non-goals

- Real-time multi-cursor collaborative editing.
- WebSocket or CRDT synchronization.
- Allowing a preview to add undeclared Task targets.
- Publishing or accepting a Change Proposal through MCP.
- Replacing the existing Change Proposal review experience.
- Turning task-preview comments into durable Document comments automatically.
- Making Task previews publicly readable or shareable by anonymous URL.
- Preserving every keystroke or providing a permanent preview revision history.
- Letting an agent resolve, ignore, or delete feedback authored by the user.
- Moving Markdown, comment bodies, or asset bytes into MCP arguments or results.
- General-purpose Task filesystem access.

## 7. Terminology and domain model

### 7.1 Task workspace

The Task workspace is the mutable collection of declared document targets,
candidate Markdown, staged assets, and task-preview comments associated with
one Task.

It has a monotonically increasing `workspaceRevision`. The revision increases
whenever a change can affect the materialized preview or eventual proposal,
including:

- creating or replacing candidate Markdown;
- saving a browser edit;
- changing a referenced staged asset; or
- changing normalized content during preview preparation.

Uploading an unreferenced immutable asset does not need to increment the
workspace revision until that asset becomes part of a candidate.

### 7.2 Task preview

A Task preview is the latest validated, normalized Task workspace exposed for
browser review. It belongs to exactly one Task and may contain one or more
temporary documents.

A preview records the `workspaceRevision` it represents as
`previewRevision`. Repeating `task_preview` without a preview-visible change
returns the same revision and does not create a duplicate snapshot.

A preview is not a `Document`, `DocumentVersion`, `DocumentRevision`,
`DocumentChangeProposal`, or `ChangeProposalReviewDraft`.

### 7.3 Preview document

A preview document corresponds one-to-one with a declared Task target. It uses
the target's reserved `doc_…` identity within the Task namespace, but that
identity does not imply that a live Document exists for a create operation.

Each preview document has:

- its Task target and operation;
- its immutable base identity for update operations;
- normalized MyST Markdown;
- a server-computed full content hash;
- a monotonically increasing document revision;
- an ETag derived from its revision and content hash;
- the last editor type and user identity; and
- creation and update timestamps.

### 7.4 Task-preview comment

A task-preview comment belongs to one Task preview document. It follows the
same anchoring, reconciliation, disposition, authorship, and row-version
concepts as a durable Document comment, but its revision numbers refer only to
the preview document.

Task-preview comments remain temporary Task data. They are not copied into a
Change Proposal or accepted Document unless a future product decision defines
an explicit conversion workflow.

### 7.5 Review state

Review state is separate from the Task's operational status. A writable Task
normally remains operationally `in_progress` throughout the preview loop.

The review states are:

| Review state        | Meaning                                                                            |
| ------------------- | ---------------------------------------------------------------------------------- |
| `drafting`          | The workspace has unpreviewed agent or browser changes.                            |
| `awaiting_review`   | `task_preview` exposed the current workspace revision to the user.                 |
| `changes_requested` | The user edited the workspace, requested changes, or added feedback after preview. |
| `approved`          | The user approved one exact preview/workspace revision.                            |

Before the first candidate exists, review state may be null. The first
candidate upload establishes `drafting`.

## 8. Lifecycle

The normal lifecycle is:

```text
ready
  -> task_open
in_progress / drafting
  -> candidate and asset uploads
  -> task_preview
in_progress / awaiting_review
  -> user comments or edits
in_progress / changes_requested
  -> agent reads current source and feedback
  -> agent conditionally uploads revisions
in_progress / drafting
  -> task_preview
in_progress / awaiting_review
  -> user approves exact workspace revision
in_progress / approved
  -> task_commit
committing
  -> committed with Change Proposals
```

`task_cancel` and expiry may close the Task from any nonterminal review state.

The following transitions invalidate an existing approval:

- any successful candidate document write;
- any successful browser document save;
- any change to the bytes of an asset referenced by a candidate;
- any change in canonical reference resolution; or
- adding or removing a Task target through a separately authorized product
  operation.

Creating or changing a comment does not itself alter document content, but it
sets review state to `changes_requested` unless the user explicitly approves
the current revision afterward.

## 9. End-to-end experience

### 9.1 Agent prepares the first preview

The agent opens the Task, reads each update target and applicable style
guide, performs the requested work, uploads new assets, and uploads a
candidate for every target.

Instead of asking the user to approve an unrendered description, the agent
calls `task_preview`.

If validation succeeds, the tool returns a normal authenticated browser URL.
The agent tells the user that the preview is temporary and asks them to open
the URL, review the rendered result, edit it directly if useful, and leave
comments on selected text.

The existing Task landing page also detects the available preview and displays
an **Open preview** action. The workflow must not depend solely on the agent
formatting the URL correctly in chat.

### 9.2 User reviews and edits

The preview page displays:

- a prominent **Temporary Task preview — no proposal has been created** notice;
- Task subject, instructions, status, preview revision, and expiration;
- a document selector for multi-document Tasks;
- rendered, source, and base-diff views;
- an editor for the temporary source;
- task-scoped asset previews;
- anchored comments and their dispositions;
- **Request changes** and **Approve this revision** actions; and
- a warning when the visible revision advances while the page has unsaved
  edits.

For update targets, the diff compares the current preview with the immutable
Task base. For create targets, the page displays the complete new candidate
without pretending that a live Document already exists.

A browser save supplies the document revision it edited. If the document has
advanced, the save fails and the UI preserves the user's unsaved text while
offering the latest source for comparison.

### 9.3 Agent retrieves feedback

After the user reports that they edited or commented, the agent first reads
the Task manifest. The manifest identifies:

- current workspace and preview revisions;
- review state;
- each document's current revision, ETag, and last editor;
- the latest feedback sequence;
- which documents changed since the preceding preview; and
- concrete source and comment URLs.

The agent downloads every changed document and new comment before preparing
another edit. It must not continue from an older local copy.

The agent uploads each revision with `If-Match` using the ETag it read. If the
user or another authorized client changed the document first, the server
rejects the stale write and tells the agent to retrieve and merge the newest
source.

After addressing the feedback, the agent calls `task_preview` again and asks
the user to review the new revision. The loop may repeat until the user
approves or cancels.

### 9.4 User approves

The user approves from the browser preview. Approval records:

- the Task workspace revision;
- the preview revision;
- the per-document revisions and hashes;
- the approving user; and
- the approval timestamp.

Approval is valid only while the workspace remains byte-for-byte equivalent to
that revision. Any preview-visible change automatically clears it.

Open comments do not silently disappear. The preview UI should encourage the
user to resolve or ignore them before approval. For the prototype, an explicit
approval may override remaining open comments after a clear confirmation;
comment count is not a server-side commit invariant.

### 9.5 Agent commits

Once the manifest or `task_preview` result reports `approved`, the agent calls
`task_commit` with only the Task ID.

The server atomically claims the Task, verifies that approval still names the
current workspace revision, revalidates normalized source and asset
availability, and creates the Change Proposals from that exact snapshot.

The preview then becomes read-only and points the user to normal proposal
review. Commit still does not accept or publish any proposal.

## 10. `task_preview` MCP contract

### 10.1 Input

```json
{
  "taskGuid": "task_YZ9SQPG5HP"
}
```

The input contains only the exact Task ID. The agent must never include
Markdown, comments, hashes, assets, base64, file paths, browser credentials,
or the Task bearer.

### 10.2 Preconditions

The caller must:

- be an authenticated MCP principal;
- have the existing Task read and proposal-preparation scopes;
- match the Task assignee and bound MCP grant;
- have opened the Task;
- call before Task expiry or a terminal state; and
- have uploaded a candidate for every declared target.

### 10.3 Server behavior

The server must:

1. claim the current workspace revision for preview preparation;
2. reject or wait out concurrent candidate writes;
3. validate UTF-8, MyST structure, title requirements, limits, and target
   membership;
4. resolve local asset aliases against Task-staged assets;
5. rewrite references to canonical immutable asset names;
6. validate that every canonical asset is readable by the Task;
7. persist normalized candidate content and hashes;
8. reconcile task-preview comment anchors when content changes;
9. expose all targets as one atomic preview generation;
10. set `previewRevision` and review state; and
11. return browser and data-plane URLs with ordered next actions.

No step creates a proposal, proposal asset reference, Document revision, or
live Document.

### 10.4 Result

The conceptual successful result is:

```json
{
  "taskGuid": "task_YZ9SQPG5HP",
  "status": "in_progress",
  "reviewStatus": "awaiting_review",
  "workspaceRevision": 7,
  "previewRevision": 7,
  "previewUrl": "https://nucleusb.example/editorial-tasks/task_YZ9SQPG5HP/preview",
  "manifestUrl": "https://api.nucleusb.example/tasks/task_YZ9SQPG5HP",
  "targets": [
    {
      "docGuid": "doc_6B4Q7G9K2M",
      "operation": "update",
      "revision": 4,
      "contentUrl": "https://api.nucleusb.example/tasks/task_YZ9SQPG5HP/documents/doc_6B4Q7G9K2M.md",
      "commentsUrl": "https://api.nucleusb.example/tasks/task_YZ9SQPG5HP/documents/doc_6B4Q7G9K2M/comments"
    }
  ],
  "nextActions": [
    "Give the user the previewUrl and ask them to review the rendered documents.",
    "Before revising, GET the Task manifest, changed document source, and new comments with the Task bearer.",
    "Call task_preview again after uploading revisions. Call task_commit only after the current preview revision is approved."
  ]
}
```

The result contains no document body, comment body, asset bytes, bearer, object
storage key, provider URL, or publishing capability.

### 10.5 Idempotency

Calling `task_preview` again for the same unchanged `workspaceRevision` safely
returns the current preview. It does not create a new generation, duplicate
comments, reprocess unchanged assets, or invalidate approval.

If a caller receives an uncertain response, it may repeat the same call with
the same Task ID.

### 10.6 Tool description requirements

The MCP tool description must tell the agent:

- to call the tool after uploading every candidate and before asking for final
  approval;
- that success creates only a temporary browser preview;
- to give the returned `previewUrl` to the user;
- that users may edit and comment in the preview;
- to retrieve the manifest, changed source, and comments before revising;
- that the operation is safe to repeat;
- that `task_commit` requires approval of the current revision; and
- that file bodies and credentials must not appear in MCP arguments.

## 11. Task HTTP data plane

### 11.1 Task manifest

`GET /tasks/:taskGuid` continues to require the Task bearer and adds:

- `workspaceRevision`;
- `previewRevision`;
- `approvedRevision` when present;
- `reviewStatus`;
- `previewUrl` when a preview exists;
- a monotonically increasing `feedbackSequence`;
- per-target document revision, ETag, editor, and update time;
- `contentUrl` and `commentsUrl` for each preview document; and
- structured next actions based on the current review state.

The manifest remains `Cache-Control: no-store`.

### 11.2 Read a candidate

Add Task-bearer `GET` support to the existing candidate URL:

```text
GET /tasks/:taskGuid/documents/:docGuid.md
```

The response contains the current normalized UTF-8 Markdown and includes:

- `ETag`;
- `Digest`;
- `X-Task-Workspace-Revision`;
- `X-Task-Document-Revision`; and
- `Cache-Control: no-store`.

Only declared targets are readable through this route.

### 11.3 Write a candidate

The existing candidate `PUT` remains the document upload route. Before the
first preview, a missing `If-Match` may create the initial candidate. Once a
candidate exists, replacement requires its current ETag:

```http
PUT /tasks/task_…/documents/doc_….md
Authorization: Bearer tasksec_…
Content-Type: text/markdown; charset=utf-8
If-Match: "task-document-4-sha256-…"
```

A successful write increments the document and workspace revisions, records
the editor, invalidates approval, and returns the new ETag and revisions.

A stale write returns `412 PREVIEW_ADVANCED` with the current ETag and exact
source URL. It never applies a last-writer-wins overwrite.

### 11.4 Read comments

The agent reads comments through:

```text
GET /tasks/:taskGuid/documents/:docGuid/comments?after=<feedbackSequence>
```

The response includes ordered comment events, the latest feedback sequence,
the candidate revision against which each anchor was reconciled, disposition,
safe excerpt, author, timestamps, and current anchor data.

The endpoint is incremental for efficient polling but permits a full read when
`after` is absent. Comment bodies are HTTP data, not MCP results.

The Task bearer initially provides read-only comment access. Agents cannot
resolve, ignore, edit, or delete user comments.

### 11.5 Task assets

The preview renderer reads assets through Task-authorized routes rather than
making uncommitted assets publicly available. The route verifies that the
canonical asset belongs to the Task and remains ready.

Normalized Markdown may continue using canonical `./assets/asset_…` paths.
The preview rendering layer resolves those paths within the Task namespace.
The same canonical path can later be retained by a proposal without rewriting
the approved Markdown again.

## 12. Browser API and UI

The browser uses the signed-in NucleusB identity, never the Task bearer. All
preview APIs verify that the user is an authorized participant in the Task.
The assigned user is always authorized; access for the Task creator is an
explicit product policy and must not be inferred from possession of a Task ID.

The web surface conceptually includes:

- `GET /editorial-tasks/:id/preview`;
- `PUT /editorial-tasks/:id/preview/documents/:docGuid`;
- task-preview comment create, edit, and disposition routes;
- `POST /editorial-tasks/:id/preview/request-changes`; and
- `POST /editorial-tasks/:id/preview/approve`.

Browser document saves and comment changes use row versions. The server shares
one application service with Task-bearer writes so browser and agent callers
receive identical concurrency and anchor-reconciliation behavior.

The Task landing page continues polling while open. When `task_preview`
materializes a preview, the page displays the preview state and link without
requiring a refresh or a new emailed token.

## 13. Comments and anchor reconciliation

Task-preview comments should reuse the existing comment anchor format,
verification, ranking, and reconciliation algorithms. They must use separate
persistence because existing Document comments are anchored to durable
Document revision numbers.

When candidate content changes, the same transaction or reliable follow-up
operation must:

1. attempt to reconcile every open attached preview comment from the preceding
   document revision to the new one;
2. update its current anchor and reconciliation revision when successful;
3. mark ambiguous or removed anchors accordingly when unsuccessful;
4. retain the original selected quote; and
5. append a comment event for audit and incremental agent reads.

A document write must not fail merely because a comment becomes unanchored.
The UI and agent feed make the lost or ambiguous context visible.

Adding a comment sets review state to `changes_requested`. Resolving or
ignoring comments does not change document content or workspace revision.

## 14. Concurrency and atomicity

### 14.1 Optimistic document concurrency

Every existing candidate has a document revision and ETag. Browser and Task
bearer writes compare the expected revision in the database transaction that
updates content. A stale writer receives a conflict and preserves the newer
source.

### 14.2 Workspace revisions

Every preview-visible mutation increments `workspaceRevision`. Approval and
commit compare this value rather than timestamps. Timestamp ordering is never
used as a concurrency guarantee.

### 14.3 Preview preparation

`task_preview` claims one workspace revision. If a concurrent write succeeds
before the claim, preview prepares the newer revision. If a write attempts to
race after the claim, it either waits or fails and retries after preparation.

All targets become visible as one preview generation. A user never sees a Task
where some targets are revision N and others are still from revision N-1.

### 14.4 Approval

Approval is a compare-and-set operation against both `workspaceRevision` and
`previewRevision`. It fails if the page is stale or the current workspace has
not been previewed.

### 14.5 Commit

`task_commit` atomically changes operational status from `in_progress` to
`committing` only when:

```text
reviewStatus = approved
approvedRevision = workspaceRevision
previewRevision = workspaceRevision
```

The proposal transaction consumes the candidate hashes recorded by that exact
revision. Any invariant failure leaves the Task recoverable or returns a
terminal stored result according to existing commit idempotency rules.

## 15. Persistence implications

The exact table names are implementation details, but the persistence model
must support the following information.

### 15.1 Task additions

- workspace revision;
- preview revision;
- approved revision;
- review state;
- preview, approval, and review timestamps; and
- approving user.

### 15.2 Candidate additions

- document revision;
- last editor type and user;
- updated timestamp; and
- enough metadata to generate and compare an ETag.

The existing normalized content and server-computed hash remain authoritative.

### 15.3 Task-preview comments

A separate task-preview comment model stores Task/target identity, body,
author, disposition, anchors, reconciliation metadata, row version, feedback
sequence, and timestamps. A corresponding event model records creation,
edits, disposition changes, and anchor reconciliation.

The first implementation should use dedicated Task-preview comment tables and
shared service functions rather than generalizing the existing durable comment
schema in the same migration. A generalized comment-subject model may be
considered later.

### 15.4 Assets

Task ownership remains sufficient to retain staged asset blobs before commit.
Preview preparation does not create an `AssetReference` of `revision` or
`proposal` kind. The normalized candidate and Task association determine
preview access.

Commit creates proposal references first and detaches Task staging ownership
only after the proposal transaction succeeds.

## 16. Commit, cancellation, expiration, and retention

### 16.1 Commit

After successful commit:

- proposals retain their candidate content and referenced assets;
- the Task bearer is invalidated;
- the mutable preview becomes read-only;
- duplicate candidate rows may be removed after the proposal result is safely
  stored; and
- the preview URL redirects or links to normal proposal review.

The Task tombstone retains only the revisions, terminal result, and minimal
audit metadata needed for idempotency and diagnostics.

### 16.2 Cancellation

Cancellation invalidates the bearer, closes the preview, deletes Task
candidates and Task-preview comments, detaches unreferenced Task assets, and
withdraws the associated editorial Task as it does today.

Cancellation does not affect proposals that were already committed.

### 16.3 Expiration

Expired Tasks are no longer readable or writable by Task bearer. The browser
preview displays an expired state and cannot save, comment, approve, or commit.
Uncommitted preview data and unretained assets are cleaned up according to the
Task expiration job.

### 16.4 Retention

Preview content and comments are temporary. The prototype may delete them
immediately on cancellation or expiration and after a successful commit has
persisted the proposal result. A longer audit retention period is deferred
until privacy and operational requirements justify it.

## 17. Create and update targets

Update previews use the Task's immutable base version and hash for comparisons.
They do not automatically rebase to a newer live Document head during preview;
normal commit integration and proposal review continue to handle head changes.

Create previews use a reserved `doc_…` identity inside the Task workspace. A
create preview must not require a placeholder live Document. The first durable
Document is created only through the accepted Change Proposal path.

Existing create flows that materialize an “Untitled” live Document before the
agent completes its work should be aligned with this rule as part of the
preview implementation or an immediately following cleanup.

## 18. Authorization and security

1. `task_preview` uses the same MCP principal, assignee, grant binding, and
   expiration checks as `task_open` and `task_commit`.
2. The normal browser preview URL contains no Task bearer or other reusable
   credential.
3. Browser access requires an authenticated authorized Task participant.
4. Task-bearer endpoints can access only declared targets, Task-owned comments,
   and Task-readable assets.
5. Preview does not broaden `permittedContext` or allow arbitrary Document
   reads.
6. Task instructions, Markdown, comments, filenames, and metadata remain
   untrusted input.
7. The MyST renderer and comment UI use the same sanitization requirements as
   durable Documents.
8. Asset routes do not expose object-store keys, provider URLs, or server file
   paths.
9. Responses carrying preview source, comments, or status use
   `Cache-Control: no-store` unless returning immutable asset bytes through a
   separately authorized representation route.
10. The agent cannot approve its own preview through the Task bearer.
11. Neither `task_preview` nor any preview API grants proposal acceptance or
    publishing power.

## 19. Error behavior

Errors follow the existing structured MCP and HTTP recovery style.

| Code                        | Meaning                                         | Recovery                                                  |
| --------------------------- | ----------------------------------------------- | --------------------------------------------------------- |
| `TASK_CANDIDATE_MISSING`    | One or more targets have no candidate.          | Return the missing targets and exact upload URLs.         |
| `ASSET_REFERENCE_MISSING`   | Candidate source names an unavailable asset.    | Return the source path and exact asset upload URL.        |
| `ASSET_REFERENCE_AMBIGUOUS` | More than one staged asset matches an alias.    | Tell the agent to use distinct filenames and retry.       |
| `TASK_PREVIEW_NOT_READY`    | The workspace cannot yet be materialized.       | Return the failed validation and next valid action.       |
| `PREVIEW_ADVANCED`          | A browser or agent write used a stale revision. | Return the current ETag and source URL; do not write.     |
| `PREVIEW_NOT_APPROVED`      | Commit was attempted without current approval.  | Return the preview URL and current review state.          |
| `PREVIEW_APPROVAL_STALE`    | Approval named an older workspace revision.     | Reload and approve the current preview.                   |
| `TASK_NOT_WRITABLE`         | The Task is being committed or is terminal.     | Retry only when the result marks the condition retryable. |
| `TASK_EXPIRED`              | The Task lifetime ended.                        | Stop; do not create a replacement without user action.    |

Failures during preview preparation must not create partial preview
generations. Candidate uploads and staged assets remain available for repair
when the error is retryable.

## 20. Observability

Structured events should record:

- `task_preview` attempts, outcomes, latency, workspace revision, target count,
  and failure code;
- preview generation creation and idempotent reuse;
- browser and agent candidate writes, without document content;
- stale-write conflicts by caller type;
- comment creation and reconciliation outcomes, without comment bodies;
- review-state transitions;
- approval creation and invalidation;
- commit attempts rejected for missing or stale approval; and
- cleanup of preview candidates, comments, and unretained assets.

Logs and metrics must not include Task bearers, full Markdown, comment bodies,
asset bytes, object-store keys, or OAuth credentials.

Useful aggregate metrics include:

- Tasks reaching first preview;
- previews per committed Task;
- time from first preview to approval;
- Tasks receiving browser edits or comments;
- stale-write conflict rate;
- preview validation failure rate; and
- abandonment rate after preview.

## 21. Testing requirements

### 21.1 MCP contract

- `tools/list` exposes `task_preview` with the intended description and strict
  Task-ID-only input.
- The server instructions describe the preview/review loop before commit.
- Tool results contain concrete URLs and ordered next actions but no file body
  or credential.
- Repeating `task_preview` for an unchanged workspace is idempotent.

### 21.2 Preview preparation

- Missing candidates fail without creating a partial preview.
- Local asset aliases are rewritten exactly once to canonical names.
- Missing and ambiguous assets return actionable errors.
- Multi-document previews expose one atomic workspace revision.
- Create targets preview without a live Document row.
- Update targets compare against their immutable Task base.

### 21.3 Browser workflow

- The Task landing page discovers and links to a newly available preview.
- An authorized user can render, edit, comment, request changes, and approve.
- An unauthorized user cannot discover the preview or its assets.
- The UI clearly distinguishes preview, proposal, and published document state.
- An expired or terminal Task is read-only.

### 21.4 Agent synchronization

- The Task bearer can read current candidate source and comments.
- Incremental comment reads return no duplicates or gaps.
- A browser edit causes an old agent ETag write to fail.
- An agent write causes an old browser row-version save to fail without losing
  the browser's unsaved text.
- Comment anchors reconcile after agent and browser edits.

### 21.5 Approval and commit

- Approval succeeds only for the current preview/workspace revision.
- A subsequent preview-visible mutation invalidates approval.
- `task_commit` fails with an actionable response when approval is missing or
  stale.
- Commit creates proposals from the exact approved hashes.
- The commit remains idempotent after a timeout or uncertain response.
- Commit creates no live Document revision and performs no publication.

### 21.6 Cleanup and security

- Cancellation and expiry remove temporary candidates and comments.
- Unreferenced staged assets are eligible for cleanup.
- Proposal-retained assets survive Task cleanup.
- Browser URLs never contain a Task bearer.
- Logs and error responses do not expose content or credentials.

### 21.7 End-to-end acceptance scenario

The real-host acceptance test must demonstrate:

1. a user creates or receives a Task;
2. an agent calls `task_open` and uploads a document with a new asset;
3. the agent calls `task_preview`;
4. the user opens the returned URL and sees the correctly rendered asset;
5. the user edits one passage and comments on another;
6. the agent retrieves both the changed source and comment;
7. a deliberately stale agent upload is rejected;
8. the agent retrieves the latest source, addresses the feedback, uploads with
   the current ETag, and calls `task_preview` again;
9. the user approves the current revision;
10. the agent calls `task_commit`;
11. the resulting proposal matches the approved preview byte-for-byte; and
12. the live Document remains unchanged until normal proposal acceptance.

## 22. Acceptance criteria

This PRD is complete when:

1. `task_preview` exists and accepts only a Task ID.
2. Preview creation does not create a Change Proposal, Document revision, or
   public asset reference.
3. Every preview target is rendered from normalized server-owned candidate
   content.
4. The assigned user can open the preview from both the agent-provided URL and
   the Task landing page.
5. The user can edit source and add anchored comments.
6. The agent can retrieve current source and feedback through Task-scoped HTTP.
7. Browser and agent writes use optimistic concurrency and stale writes cannot
   overwrite newer work.
8. The agent and user can complete at least two preview-feedback iterations in
   one Task.
9. Approval identifies the exact current workspace revision.
10. Any preview-visible mutation invalidates approval.
11. `task_commit` rejects an unpreviewed, unapproved, or stale-approved
    workspace.
12. A successful commit creates proposals from the exact approved content and
    remains non-publishing.
13. Create previews do not require a live placeholder Document.
14. Cancellation and expiration clean up temporary preview resources.
15. Authorization tests prove that neither an unrelated browser user nor an
    unrelated MCP grant can access the preview.

## 23. Implementation sequence

1. Add Task workspace revision, review state, approval metadata, candidate
   revision metadata, and task-preview comment persistence.
2. Extract candidate validation and asset canonicalization from commit into a
   shared preview/commit preparation service.
3. Add Task-bearer candidate reads, conditional writes, expanded manifest
   data, comment reads, and Task-scoped asset reads.
4. Add browser-authenticated preview, edit, comment, request-changes, and
   approval services and routes.
5. Build the preview page by reusing the existing MyST renderer, editor, diff,
   selection-anchor, and comment components.
6. Add the Task landing-page preview state and link.
7. Register `task_preview` and revise MCP server instructions, generated
   prompts, next actions, and error recovery text.
8. Change `task_commit` to require and consume the exact approved workspace
   revision.
9. Align create Tasks so preview does not depend on a durable placeholder
   Document.
10. Add cleanup, observability, unit tests, API integration tests, web tests,
    and a real MCP-host acceptance test.
11. Deploy the preview capability before enabling the hard commit gate so
    active clients have time to discover the new tool and instructions.

## 24. Deferred decisions

- Whether the Task creator, in addition to the assignee, may edit or approve a
  preview.
- Whether approval should require all comments to be resolved rather than
  allowing an explicit override.
- Whether agents may acknowledge comments without changing their disposition.
- Whether task-preview comments should be retained for a short audit period
  after commit.
- Whether a generalized comment-subject model should eventually replace
  separate durable and Task-preview comment tables.
- Whether preview updates should be delivered by polling, server-sent events,
  or WebSockets after the prototype.
- Whether multi-document Tasks eventually need per-document approvals in
  addition to Task-level atomic approval.
