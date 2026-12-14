# PRD-020: Read-only document revisions and Revert

Status: implemented

Prepared: 2026-10-27

Implemented: 2026-10-27

## 1. Summary

Make published document revisions directly viewable from History, and let a
document owner revert the published document to an earlier revision. Historical
views are read-only. Revert publishes a new revision containing the selected
revision's title, text, and referenced files, with an automatic audit note and
an optional reason. Every existing revision remains unchanged and accessible.

For example, when revision 18 is current, reverting to revision 12 creates
revision 19. Revision 19 has revision 18 as its parent and the same title and
source content as revision 12. It records who performed the revert, when they
did it, and which revision they restored.

## 2. Confirmed product decisions

- Only current document owners may revert published documents.
- Revert restores the entire selected revision. Selective Undo is outside this
  release.
- Restore the historical title, text, and referenced files. Keep current
  document identity, slug, ownership, document type, and access rules.
- Before publication, show a confirmation, a comparison against the current
  document, and an optional reason field.
- Always generate an audit note identifying the restored revision, even when
  the owner supplies no reason.
- If the document advances after review, require review against the new current
  revision. Never merge a revert with intervening edits.

## 3. Problem and current implementation

History currently lists revision metadata and compares two revisions, but the
revision labels do not open a rendered historical document. Users must be able
to inspect the version they intend to restore and share a stable link to it.

The existing implementation already provides:

- Reversible revision patches and hash-verified historical reconstruction.
- Paginated revision metadata and source comparison APIs.
- `GET /api/v1/documents/:id/revisions/:revision`, returning reconstructed
  revision number, title, and MyST source.
- `POST /api/v1/documents/:id/restore`, used by an owner-only recovery panel in
  the manual editor. It appends a revision with a default restore summary.
- Retained revision asset references, installed viewer identities, and comment
  anchor reconciliation on published changes.

The existing restore endpoint delegates to the normal append path, including
stale-save three-way merging and retries. A revert using that behavior can
produce content different from the selected historical revision. The historical
read response also needs revision metadata, and the History UI currently fetches
only the first 100 revisions without exposing pagination.

Relevant implementation areas:

- [Document pages](../apps/web/src/features/documents/pages.tsx)
- [Application routes](../apps/web/src/app/App.tsx)
- [Document API and reconstruction](../apps/api/src/modules/documents/routes.ts)
- [Patch codec](../apps/api/src/modules/documents/history.ts)
- [Shared contracts](../packages/contracts/src/index.ts)
- [Database models](../packages/database/prisma/schema.prisma)
- [Asset validation and references](../apps/api/src/modules/assets/service.ts)

## 4. Prior art and relationship to existing PRDs

[MediaWiki history](https://www.mediawiki.org/wiki/Help:History) links revision
dates to historical versions and supports comparisons against the current or
previous revision. [MediaWiki reverting](https://www.mediawiki.org/wiki/Help:Reverting)
distinguishes whole-version restoration from selective Undo, which attempts to
remove an edit while retaining later changes. Biotic's Revert means whole-version
restoration only; it must not imply selective Undo or last-editor rollback.

[Confluence's documented version-history flow](https://confluence.atlassian.com/conf716/page-history-and-page-comparison-views-1108682039.html)
offers historical viewing, comparison, navigation, and restoration with a change
comment. Restoration creates a new current version and retains intervening
history. This is the reference interaction for Biotic's explicit Revert action.

[Wikipedia's permalink documentation](https://en.wikipedia.org/wiki/Help:Permanent_link)
also identifies an important limit: historical text does not guarantee that all
images or embedded content look exactly as they did at the original time.
Biotic's fidelity guarantee is defined in section 6.

This PRD extends PRD-004's History UI and **supersedes its section 13 instruction
to apply stale-save merge rules to restores**. Normal document editing retains
its existing merge behavior. Preserve PRD-009's retained assets, PRD-015's comment
closure and provenance rules, PRD-016's MyST support profile, and PRD-018's pinned
viewer installations.

## 5. Goals and scope limits

### Goals

- Inspect any accessible published revision in a rendered, read-only view.
- Share a revision-specific URL that survives refresh and later publication.
- Make the consequences of Revert reviewable before publication.
- Publish exactly the selected historical content as one new linear revision.
- Preserve history, permissions, comments, private work, and asset retention.
- Make reverts identifiable and navigable in the audit history.

### Outside this release

- Selective Undo, range reverts, or one-click last-editor rollback.
- Proposing a revert as a non-owner.
- Editing an old revision or branching from a historical view.
- Historical snapshots of ownership, document type, access rules, or comments.
- Restoring deleted documents or bypassing existing deletion/access rules.
- Revision deletion, suppression, retention policy changes, or renumbering.
- Archived application builds, historical CSS, or pixel-identical screenshots.
- A new storage model for full historical document copies.

## 6. Historical document view

### 6.1 Route and entry points

Add the authenticated web route:

```text
/documents/:id/revisions/:revision
```

Make each revision number and timestamp in History a normal link to this route.
Keep comparison radio controls separate from navigation so clicking a revision
does not unexpectedly change the selected comparison. Links support keyboard
navigation, opening in a new tab, copying, browser Back/Forward, and refresh.

The route always pins the requested revision. If that revision happens to be
current, it remains a read-only revision view and does not become an editor or
redirect to the unpinned current-document URL.

### 6.2 Presentation and navigation

Show the historical title and rendered source using the shared MyST renderer.
Display a prominent banner above the document containing:

- `Viewing revision R` and `Read-only`.
- Revision author, creation date/time, and change summary when present.
- A clear indication of whether R is current or historical.

Use the application's timestamp conventions, with an absolute date/time
available rather than only relative time. Provide:

- View current document.
- Revision history, preserving the originating comparison/list position where
  practical.
- Previous and next revision, with unavailable boundaries disabled.
- Compare with current, when a different current revision exists.
- Revert, available only to current owners for an eligible historical revision.

Read-only applies to document persistence. Viewers may retain ordinary temporary
reader interactions such as zoom, selection, and scrolling. Do not show manual
or AI editing, commenting, comment closure, ownership management, type changes,
deletion, or publication controls. Do not initiate draft/proposal creation or
saved-edit writes while loading or interacting with this view.

Historical revision records remain immutable on the server. Hiding controls
does not replace server authorization. Owners can still independently navigate
to the normal current-document editing route.

### 6.3 Fidelity boundary

The view must use the selected revision's title, exact stored MyST source,
referenced managed file bytes, and explicitly pinned viewer installations and
settings. Do not resolve an old file path to a replacement upload or substitute
a newer viewer installation. Reuse retained objects; viewing and reverting do
not duplicate file bytes unnecessarily.

Render using the current application interface and supported renderer. External
links continue to point to their existing destinations; they do not become
historical snapshots of other documents or websites. Current ownership and type
are not historical metadata; omit them or explicitly label them as current.

Do not overlay current comments or their current anchors on historical text.
Historical comment state is outside scope. Omit saved-work, proposal-review,
and draft sidebars from the historical view.

If a retained file or viewer is unavailable, show an explicit unavailable state
without silently substituting content. Preserve existing access checks and
rendering protections. An unavailable revision must never fall back to showing
the current document under a historical banner.

## 7. Revert interaction

### 7.1 Availability

Show Revert on historical rows in History and in the historical document view
when the signed-in user is a current owner. Non-owners may inspect history under
the document's normal read rules but receive no Revert action. Enforce ownership
again when publishing, including direct API calls and ownership changes that
occur while a dialog is open.

The current revision is labeled Current and cannot be reverted to itself. If
an older revision already has the same title and content as current, explain
`This revision already matches the current document` and create no revision.

### 7.2 Confirmation and comparison

Selecting Revert opens a review dialog or equivalent dedicated review surface.
Opening it has no publication side effects. Load the latest current revision
and bind the review to that exact revision number.

Show the target revision, its author/date, and the current revision being
replaced. Explain:

> This will publish the contents of revision R as a new revision. All existing
> revisions will remain in history.

Display the source comparison in the **current to selected revision** direction:
additions and deletions must describe what confirming Revert will actually do.
Include title differences. The existing chronological comparison can be reused
or adapted, but must not present the opposite direction as the proposed change.
Retain accessible diff markers and line labels rather than relying on color.

Provide an optional reason, Cancel, and a final `Revert to revision R` button.
Disable publication while review data is loading, when an error prevents an
accurate comparison, and while a request is pending. Preserve the reason across
recoverable errors. Cancel creates no revision and changes no working state.

### 7.3 Success and subsequent recovery

After success, navigate to the current document and report:

```text
Reverted to revision 12 as revision 19.
```

Refresh affected document, History, comparison, library, and publication/work
summaries using the normal published-change invalidation conventions. History
must immediately expose the new revision and its link to the restored revision.

A revert can itself be reversed through the same flow: select the revision that
was current before the revert and publish it as another new revision. No special
history deletion or destructive undo operation is needed.

### 7.4 Existing editor recovery action

Use Revert consistently in user-facing copy. Replace the editor's independent
Restore behavior with the shared review and publication flow, or link its
recovery entry point into that flow. Do not leave a second path that merges stale
restores or bypasses confirmation.

If the editor has unsaved changes, require an explicit choice to save for later
or discard before leaving it for the revert flow, with Cancel available. Saving
for later must succeed before navigation. Previously saved private work remains
intact; Revert must not consume or overwrite it.

## 8. Publication semantics and concurrency

The revert operation receives a target revision R and the current revision N
that the owner reviewed. The server reconstructs the target itself; it does not
trust client-submitted replacement source.

In one atomic publication transaction:

1. Verify the document is live, the actor is a current owner, and R belongs to
   this document and is available.
2. Verify the document's current revision is exactly N.
3. Reconstruct and hash-verify R from a consistent document/revision snapshot.
4. Check whether title and content already equal current; return a no-change
   result without writing if so.
5. Validate retained references and publication eligibility without changing the
   selected source. Report errors explicitly.
6. Append revision N + 1 with parent N and a reversible delta from N to R's
   content, retaining the existing latest-body-plus-deltas storage design.
7. Update the current document's title, content, content hash, revision number,
   and ordinary publication metadata. Preserve identity, type, and ownership.
8. Record revert provenance and retained asset references, reconcile comments,
   and perform normal published-change bookkeeping.

All writes succeed together or roll back together. Reconstruction for ordinary
historical viewing must also avoid combining a current body and patch chain
from different states during concurrent publication.

If current differs from N, return `DOCUMENT_ADVANCED` with the new current
revision. Do not merge, retry against the newer revision, or automatically
publish after refreshing. Refresh the comparison, retain the optional reason,
and require an explicit new confirmation.

Disable repeated submission in the UI and enforce the expected-current check
atomically on the server. Concurrent or repeated requests based on N can create
at most one revision. After an uncertain network outcome, refresh current state
and history before offering another attempt; never silently retry against a
newer base.

Older content that no longer satisfies current publication rules remains
viewable where the renderer supports it. If exact restoration is impossible,
report the specific validation or integrity problem and leave the document
unchanged. Do not normalize, repair, upgrade, or partially restore the source
silently to make Revert succeed. Preserve legacy stored titles where applicable.

## 9. Audit metadata and contracts

Add structured provenance to newly created revert revisions:

| Field                    | Meaning                                                           |
| ------------------------ | ----------------------------------------------------------------- |
| `revertedToRevision`     | Revision whose title/content were restored, on the same document. |
| `revertReason`           | Optional owner-supplied explanation.                              |
| Existing parent revision | Current revision replaced by this publication.                    |
| Existing creator/time    | Actor performing Revert and the actual publication time.          |
| Existing change summary  | System-generated revert note, optionally including the reason.    |

Use a nullable persisted target revision reference and reason, with the exact
database field names following repository conventions. Return them in revision
summary and detail contracts. Ordinary revisions have null revert provenance.
Do not infer machine-readable provenance by parsing free-form summaries.

Generate `Reverted to revision R` independently of the optional reason. The
reason may contain at most 500 characters and is stored in full. Keep the
existing bounded change-summary contract; if necessary, include a shortened
reason excerpt in that summary and expose the complete reason through the
structured metadata. Escape all displayed user input normally.

History labels the new entry as a revert and links the target revision. The
original revision keeps its original creator and timestamp; the new revision
must not impersonate its author. Preserve existing proposal attribution on old
entries and do not manufacture a proposal for a direct owner revert.

Extend the historical detail response with author, creation time, summary,
parent revision, and revert provenance, along with a separate current revision
and current permission context where needed. Never label current metadata as
metadata from the selected revision. Bind historical query data to document ID
and requested revision so loading/navigation cannot briefly show the wrong body.

Reuse the existing history, reconstruction, and comparison services. Retain
`POST /api/v1/documents/:id/restore` as the shared publication operation unless
there is a concrete compatibility reason to introduce an alias. Its public
product name is Revert, and its semantics become exact restoration with strict
`baseRevision` checking. Add an explicit optional reason field; if legacy
`changeSummary` input remains accepted, treat it as supplemental explanation,
never as a replacement for the automatic audit note.

Keep schemas in `@nucb/contracts`. Return typed errors for missing revisions,
authorization failures, no changes, document advancement, invalid input,
unavailable assets, and reconstruction integrity failure. Preserve the normal
access behavior of deleted or inaccessible documents. Draft-link credentials
must not gain published-document read or revert authority through these routes.

Existing revisions require no rewriting or renumbering. New nullable provenance
fields may require a migration. Do not backfill earlier restores as structured
reverts based solely on their free-form change summaries. Preserve metadata in
the existing recovery/export path where revision records are exported.

## 10. Comments, drafts, and saved work

Treat Revert as a normal new publication for comment anchor reconciliation from
N's content to the restored content. Keep comments, authorship, event history,
closure status, and original anchor evidence. Comments whose passages disappear
may become orphaned or ambiguous under existing rules. Reintroducing a passage
does not reopen a permanently closed comment or restore historical comment
state.

Do not accept, reject, delete, close, consume, or rewrite active proposals,
drafts, or private saved edits as a side effect of Revert. Their existing base
revisions remain intact. When users resume or publish them, the normal
out-of-date work and merge/review rules apply against the new current revision.
Do not replace an independently open editor's working copy in place.

## 11. History completeness and accessibility

Expose the API's cursor pagination through Load older revisions or equivalent
navigation. Users must be able to reach revisions older than the first 100 while
retaining selected comparison revisions. Paging must not change which revision
is current; derive that from authoritative current metadata, not the first row
of an arbitrary loaded page.

Keep the current badge, author, timestamps, change summaries, line counts, and
existing comparison selection behavior. Support revision 1 and one-revision
documents without invalid comparison requests. Show loading, empty, and error
states rather than leaving unexplained blank panels.

Use real links for navigation and buttons for actions. Give each repeated Revert
control an accessible name that identifies its revision. The confirmation must
manage focus, support keyboard cancellation, and announce publication errors
and success. Do not nest interactive elements inside a clickable history row.

## 12. Acceptance criteria and validation

1. Clicking a revision number or timestamp opens the correct rendered title and
   content at a stable revision URL; refresh, new tabs, and Back/Forward work.
2. A pinned current-revision URL remains read-only after later publications and
   continues to display its originally requested revision.
3. The historical view identifies the revision, author, date, summary, and
   read-only state and exposes the navigation described above.
4. Historical rendering loads retained file bytes and exact viewer installations,
   including files/viewers absent from the current document; unavailable inputs
   produce explicit errors rather than substitutions.
5. Historical views provide no document mutation controls, current comment
   overlays, or automatic draft/saved-edit writes.
6. Non-owners cannot revert through either UI or API. Removing ownership or
   deleting the document while confirmation is open prevents publication.
7. Confirmation compares current to target in the direction of the proposed
   revert, includes title differences, accepts an optional reason, and makes no
   writes when canceled.
8. Reverting revision 18 to revision 12 produces only revision 19, parented by 18,
   with exactly revision 12's title/content and retained references. Reconstructing
   revisions 1 through 18 still gives their unchanged historical values.
9. The new revision credits the reverting owner, uses the new publication time,
   always includes the automatic note, and links to revision 12 using structured
   provenance. Reasons remain available in full within their input limit.
10. Ownership, type, identity, proposals, drafts, and saved edits are unchanged.
    Comment reconciliation preserves authorship, history, and permanent closure.
11. Publication between comparison and confirmation, including a race during the
    transaction, returns `DOCUMENT_ADVANCED` with no partial revert. A new review
    and explicit confirmation are required; no automatic merge occurs.
12. Double-clicks and concurrent duplicate requests create at most one revision.
    Reverting already-matching content creates no revision.
13. Validation, missing-asset, and integrity failures leave current content,
    revision count, asset references, and comment state unchanged.
14. The existing editor recovery entry point follows the same confirmation and
    concurrency semantics and protects unsaved edits before navigation.
15. More than 100 revisions remain reachable; revision 1, current revision,
    invalid IDs, single-revision documents, and comparison boundaries work.
16. A revert can be reversed by restoring its preceding revision through the same
    flow, creating another new revision without changing older records.

Use focused API integration tests for exact reconstruction/publication,
authorization, atomic failure, comment/assets integration, and concurrent writes.
Use browser tests for historical navigation and rendering, confirmation diff
direction, optional reasons, permission visibility, stale-review recovery,
unsaved work, pagination, and keyboard interaction. Run the repository's
applicable formatting, lint, type, test, and build checks when implementing.

## 13. Implementation sequence

1. Extend revision provenance and shared detail/summary contracts, including any
   migration and export handling required for the new nullable metadata.
2. Make historical reads consistent and extend their metadata; implement exact,
   atomic revert publication using existing revision, asset, and comment helpers
   without invoking stale-save merging.
3. Add the historical document route, shared rendered view, banner, and revision
   navigation; link History entries to it.
4. Build the shared confirmation/comparison flow, owner-only Revert actions,
   automatic note, optional reason, and stale-document recovery.
5. Unify editor recovery behavior, protect unsaved work, and expose history
   pagination with complete loading/error/accessibility states.
6. Complete targeted integration/browser validation and update development and
   recovery documentation for the implemented behavior.

No further product decisions are required to begin implementation within this
scope. Selective Undo, proposed reverts, historical settings/comments, and
archived rendering remain separate future work.
