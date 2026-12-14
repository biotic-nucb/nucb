# PRD-015: Comment logic for drafts

Status: proposed

Prepared: 2026-10-19

## 1. Summary

Copy the main document's comments into each new draft as an independent
snapshot. Users and agents can use inherited comments to guide editing,
add comments, and close comments locally. When an owner publishes a draft
of their own document, merge its comment changes into main. When a user
proposes changes to someone else's document, keep their comment changes
with the draft/proposal, even after the owner accepts its content.

Comments have two workflow states: **open** and **closed**. Closing is
permanent; there is no reopening. A closed comment may have a reason such
as **addressed** or **dismissed**. Further discussion requires a new comment
with current context.

For an owner's draft, closure in either main or draft wins. Comments added
independently to either side are kept. A stale open copy cannot reverse a
closure.

This PRD supersedes PRD-005's reopening behavior and extends the draft and
proposal workflows in PRD-007, PRD-008, and PRD-012. It applies equally to
manual editing, agent editing, and manual AI context exchange.

## 2. Current model and problem

`Document` and `Draft` are separate records. A `DraftDocumentTarget`
identifies which document to update and its base revision;
`DraftDocumentCandidate` holds proposed Markdown and has its own revision
history. One draft can target several documents, and multiple drafts can
target the same document. A draft is not another normal document with a
parent ID.

Published comments currently live in `DocumentComment`; draft comments
live in `DraftPreviewComment`. Draft creation does not copy published
comments. The agent's draft comments endpoint returns only draft comment
events, and the preview shows only draft comments. A fresh draft can
therefore appear to have no feedback despite open comments in main.

Manual AI context downloads separately query both stores, so the comments
an agent receives depend on the exchange method. This proposal establishes
one draft comment snapshot and consistent merge behavior.

## 3. Terminology and authority

- **Main:** the published document and its comments.
- **Draft editor:** the user assigned to edit the draft. An agent acts under
  that user's authorization, not as an independent comment owner.
- **Self:** the draft editor owns the target document.
- **Other:** the draft editor is contributing to someone else's document.
- **Inherited:** copied from a main comment present when the draft forks.
- **Draft-origin:** first created within the draft.
- **Fork:** the transaction recording the source revision and comment
  snapshot.
- **Merge:** acceptance that applies content and eligible comment changes
  to main. Saving, uploading, submitting for preview, and creating a
  proposal are not merges.

Preserve authorship independently of document and draft ownership. Only a
comment's author may edit its wording. The document owner can close any
main comment. The draft editor can close any local draft comment, including
an inherited comment authored by someone else. Authors may close their own
comments where they have access. These permissions do not let contributors
change someone else's main comment workflow through proposal acceptance.

Manual edits directly to main act immediately on main. Manual edits inside
a draft follow the same rules as agent edits inside it.

## 4. Merge decision table

The left columns describe the system at merge time. Apply the table
independently to each document target.

| Document owner | Comment origin                    | State in main at merge | State in draft at merge | Merge action                           |
| -------------- | --------------------------------- | ---------------------- | ----------------------- | -------------------------------------- |
| Self           | Inherited                         | Open                   | Open                    | Keep open                              |
| Self           | Inherited                         | Open                   | Closed                  | Close in main                          |
| Self           | Inherited                         | Closed                 | Open                    | Keep closed                            |
| Self           | Inherited                         | Closed                 | Closed                  | Keep closed                            |
| Self           | Added to main after draft started | Open or closed         | Absent                  | Keep main comment and its state        |
| Self           | Added to draft                    | Absent                 | Open                    | Add to main as open                    |
| Self           | Added to draft                    | Absent                 | Closed                  | Add to main as closed                  |
| Other          | Inherited                         | Any                    | Any                     | Keep main comment unchanged            |
| Other          | Added to main after draft started | Open or closed         | Absent                  | Keep main comment and its state        |
| Other          | Added to draft                    | Absent                 | Open or closed          | Keep with proposal; do not add to main |

The Self / Inherited / Closed / Open row is intentional: a comment can be
open at fork, then be closed in main while the draft still holds its old
open copy. No reopening occurred. Keep the comment closed at merge.

For Other targets, leaving main comments unchanged means preserving their
wording and workflow state. Their anchors still reconcile against the
accepted content, as with any published revision.

## 5. Snapshot and identity requirements

1. At fork, copy all existing main comments, including closed comments for
   history. Show open comments by default. Preserve body, author, original
   creation time, workflow state, closure attribution, and anchor evidence.
2. Give each draft copy its own storage ID and retain its source main
   comment ID. Record baseline body, state, source row version, source
   document revision, and fork time. Timestamps alone are insufficient to
   identify origin or determine which wording changed.
3. Record whether each comment is inherited or draft-origin. Never deduplicate
   independently authored comments by matching wording or excerpts.
4. Snapshot comments and the document base consistently. If source anchors
   refer to another revision, reconcile them to the chosen draft source;
   preserve uncertain matches as unanchored.
5. Make inherited comments available before the first candidate upload.
   Anchor them to the base content initially, then reconcile through the
   first candidate and subsequent draft revisions.
6. Opening a draft again, refreshing, renewing credentials, or downloading
   context must not recopy comments or overwrite local changes.
7. Main comments added after fork need not be synchronized into the active
   draft, but must survive merge. Live synchronization across active drafts
   is outside this PRD.
8. A new document has no inherited comments. Publishing it promotes its
   draft-origin comments under the Self rules.

## 6. Permanent closure

The allowed transition is `open -> closed`. Remove reopening from browser
controls, APIs, agent tools, imports, and merge logic. Repeating a closure
is idempotent. Record actor, time, reason, and source context for accepted
closure actions.

For an inherited comment on a Self target:

```text
merged.closed = current_main.closed OR draft.closed
```

Reasons are metadata, not competing workflow states. If both sides closed
independently, preserve both closure events. Keep an existing main closure's
displayed reason; if only the draft closed, use its reason. No user decision
is needed to merge concurrent closures.

Uploading Markdown does not automatically close feedback. Closure requires
an explicit authorized action. An agent can perform it when authorized by
the user, with the user's permissions.

Hidden comments or comments omitted from a draft upload never mean deletion.
This feature introduces no comment deletion or automatic cleanup workflow.

## 7. Merging comment wording

For Self targets, compare the fork baseline body with current main and draft
bodies. Anchor reconciliation and metadata changes do not count as wording
changes.

| Main wording since fork | Draft wording since fork | Result                        |
| ----------------------- | ------------------------ | ----------------------------- |
| Unchanged               | Unchanged                | Keep main wording             |
| Changed                 | Unchanged                | Keep main's author edit       |
| Unchanged               | Changed                  | Apply draft's author edit     |
| Changed                 | Changed identically      | Keep the shared wording once  |
| Changed                 | Changed differently      | Require an explicit selection |

For conflicting edits, retain both versions and require a choice before
publishing. Verify body-edit permissions, including when resolving the
conflict. A stale conflict choice cannot overwrite a later main edit.
Wording selection cannot reopen a closed comment.

For Other targets, draft wording changes never propagate; keep main wording.

## 8. Merge timing, authorization, and concurrency

Record a server-derived propagation policy per target at fork:
`owner_merge` for Self and `proposal_local` for Other. Determine ownership
from the assigned editor and verified document ownership, not from client
claims. The identity of the person eventually accepting a proposal does
not change its origin policy. An owner accepting another contributor's
proposal must not promote that contributor's local comments or closures.

Recheck ownership and authorization at acceptance. Reassignment or an
ownership change must not silently upgrade a proposal-local target to owner
propagation. Reject an incompatible workflow or explicitly reinitialize it.
Use separate policies for differently owned targets in the same draft.

Creating a proposal freezes the eligible comment changes associated with
its content snapshot. Later acceptance uses that snapshot. Subsequent draft
activity must not change what the proposal contains. Preserve proposal-local
comments for their existing authorized audience; acceptance does not make
them public main comments.

At acceptance:

1. Read the approved content/comment snapshot and current main comments.
2. Verify permissions, content concurrency, and wording conflict choices.
3. Keep comments added only to current main.
4. For Self, update inherited comments by source ID and promote new draft
   comments with their current state, author, timestamps, and history.
5. Reconcile resulting anchors against the final accepted Markdown.
6. Commit document changes, comment changes, provenance, and audit events
   together. A failure rolls back the entire acceptance.

Lock or use optimistic concurrency so a main closure or wording edit between
read and commit is not lost. Recheck stale decisions rather than overwriting
new main state. Persist a unique promotion mapping from draft comment to
main comment, so retries cannot duplicate comments or closure events.

Inherited comments retain their existing main identity. Newly promoted
comments retain their draft origin, author, original creation time, and
closure attribution. Record the merge actor separately from those actors.

If an inherited comment or source document was deleted through an existing
workflow, do not silently recreate it; report a conflict under that workflow.

Permit an owner's comment-only draft to publish even when Markdown has not
changed. Apply comments atomically without inventing a content revision. A
draft with no content or comment changes remains a no-op. Local comments
alone do not constitute a content proposal for someone else's document.
Discarding a draft or rejecting a proposal propagates nothing.

## 9. Anchors and user experience

Keep workflow state separate from anchor health. A closed comment may be
attached; an open comment may be ambiguous or orphaned. Changed or deleted
passages never imply closure or comment deletion.

Draft copies reconcile from base content through candidate revisions. At
merge, reconcile existing main comments from current main to final content,
and promoted draft comments from candidate content to that same final
content. Do not transplant offsets between revisions without verification.
Keep original evidence, quotes, revision references, and failure reasons
when no confident attachment exists.

The preview shows inherited and draft-origin comments together, with origin
labels and an Include closed filter. Explain that closure is permanent and
new discussion requires a new comment. For Other targets, explain that
comments and closures stay with the draft/proposal and do not propagate.

## 10. Agent retrieval and manual file exchange

Use the same draft snapshot for browser preview, agent retrieval, and manual
AI context exports. Do not present an inherited copy and a separate live
main copy as two independent actionable comments.

- Require agents to read current draft comments on the first editing pass
  and subsequent passes, even before any candidate exists.
- Include origin, source identity when applicable, state, closure reason,
  author, revision, and anchor evidence. Keep full history accessible.
- Initial retrieval includes inherited comments even if no user has yet
  created a draft comment event. Incremental cursors must not skip the fork
  snapshot.
- Default actionable feedback to open comments, including unanchored open
  comments with their quotes. Make closed history separately available.
- Export the same snapshot in `comments.md` and context JSON; remove the
  separate append of live published comments.
- Markdown/context imports cannot forge authorship or provenance, reopen
  comments, or implicitly close omitted comments.

Apply these requirements to the current HTTP workflow and the MCP App
proposed in PRD-014.

## 11. Storage and migration

Extend draft comment storage with origin, source identity, fork baseline,
and promotion provenance. Store initialization markers and propagation policy
per target. Keep draft/source anchor revisions distinct. Add uniqueness
constraints for inherited copies and promotion mappings.

Replace open/resolved/ignored dispositions with open/closed and an optional
closure reason. Map `resolved` to closed/addressed and `ignored` to
closed/dismissed. Preserve historical events, including old reopenings,
without permitting new reopenings. A currently open comment stays open
during migration even if its history contains a previous closure and reopen.

Initialize pre-feature active drafts once from current main comments in a
transaction. Record the actual comment snapshot time and baseline; do not
pretend this reconstructs the original fork. Preserve existing draft comments
as draft-origin unless reliable provenance proves otherwise. Never infer
lineage from matching text. Leave already frozen proposals and completed
drafts unchanged. Initialization does not itself trigger propagation.

Update contracts, services, routes, UI, instructions, exports, and tests
together. Server enforcement is required; hiding a reopening button alone
is insufficient.

## 12. Acceptance criteria and validation

1. New drafts contain correctly attributed inherited snapshots, including
   closed history and anchor evidence, before the first candidate upload.
2. Preview, initial agent reads, and manual context agree about the same
   draft comments and do not duplicate live main comments.
3. Tests cover every row of the merge table, including main closed / draft
   open after a concurrent main closure.
4. Main comments added after fork survive. New Self draft comments propagate
   once, including closed comments and their history.
5. Accepting an Other proposal changes no main wording or workflow state and
   promotes no draft comments. Existing main anchors follow accepted content.
6. Multiple drafts, retrieval retries, and acceptance retries preserve
   identity and idempotency. Independent comments with identical text stay
   distinct.
7. No browser, API, agent, import, or merge path can reopen a comment.
   Repeated closure is safe; concurrent reasons preserve both audit events.
8. Author-only wording edits, owner closure, and draft-local closure are
   enforced. Forged source IDs and propagation policies are rejected.
9. Wording tests cover unchanged, single-side edit, identical concurrent edit,
   conflicting concurrent edit, stale conflict choices, and anchor-only edits.
10. Concurrent edits/closures are preserved, and failed acceptance leaves
    content and comments unchanged. Retry creates no duplicate records.
11. Cover differently owned targets, new documents, owner comment-only
    publishing, and acceptance using a frozen proposal comment snapshot.
12. Test anchors when passages change or disappear and final merged content
    differs from both main and candidate. Preserve uncertain comments as
    unanchored without changing workflow state.
13. Saving, submitting, discarding, and rejecting never propagate comments.
14. Migration preserves current states, historical events, authorship,
    existing draft comments, and one-time initialization behavior.
15. Browser checks verify origin labels, closed-history filtering, permanent
    closure, wording conflict review, and proposal-local explanations. API
    integration checks verify authorization, concurrency, and atomicity.

## 13. Implementation sequence

1. Add snapshot/provenance storage, closure representation, policy, uniqueness
   constraints, and migration.
2. Centralize comment permissions and permanent closure; remove reopening.
3. Snapshot every draft-creation path and initialize active drafts safely,
   including drafts without a candidate.
4. Unify preview, agent, and manual-context comment reads and instructions.
5. Implement per-target comment merge, wording conflict review, anchor
   reconciliation, and atomic acceptance with retry protection.
6. Update controls and proposal-local explanations; validate the acceptance
   criteria across manual and agent workflows.
