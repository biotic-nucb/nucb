# PRD-017: Home page reorganization

Status: implemented

Prepared: 2026-10-24

## 1. Summary and product decision

Replace the current default My documents screen with a **Work First** home
page. Give early contributors a clear place to resume unfinished work while
keeping other contributors' published changes and open discussions visible.

The home page has three distinct sections:

1. **Continue your work:** a compact, full-width list of unfinished work at
   the top of the page.
2. **Recently changed:** recently published documents and revisions below
   the work section, occupying the wider lower column.
3. **Your discussions:** relevant open comments in the narrower lower column.

Published documents, unfinished changes, and open comments must have different
labels, destinations, and actions. A published document with a draft revision
is still a published document; the unfinished revision is a separate work item.

Work First is the chosen initial layout. Community First is a possible later
change once more people contribute. Keep these sections independently
composable so they can be reordered without redesigning their data or
workflows. Do not add a layout picker or automatically switch layouts in this
release.

## 2. Problem and audience

Early adopters are likely to contribute more than typical future readers.
They will write documents, develop style guides, read each other's work,
discuss conventions, and revise existing material. Home should support that
daily loop: resume work, publish or propose changes, notice other people's
contributions, and participate in discussion.

The current sidebar places My documents, My drafts, Pending comments, Saved
edits, All documents, Watching, Recently changed, and document types at one
level. These represent different concepts but appear to be peer collections.
Draft counts, saved-edit indicators, and public comment counts also share the
same document metadata line.

The result makes it difficult to tell whether an item is a document to read,
unfinished work to resume, or feedback to consider. Starting at My documents
also hides community changes behind another navigation choice.

This PRD addresses that immediate engagement problem. It does not establish
the final information architecture for a large documentation system.

## 3. Goals and scope limits

### Goals

- Returning contributors can find and resume unfinished work immediately.
- New-document drafts, revisions to existing documents, and private saved
  edits are recognizable without opening them.
- Other contributors' published work remains visible on every Home visit.
- Open discussions invite participation without implying every comment is
  an overdue task for the document owner.
- Document browsing and search remain easy to reach.
- Style guides remain prominent during the community's formative period.
- Existing editing, review, proposal, publication, and comment permissions
  continue to govern every action.

### Outside this release

- Categories, tags, hierarchical collections, and their administration.
- Following/watching subscriptions; the existing Watching placeholder is
  omitted from navigation until it has working behavior.
- A complete event feed, comment-event timeline, notifications, mentions,
  unread state, last-seen tracking, or an activity inbox.
- New reply/thread semantics for comments. Present the existing comment
  model accurately rather than inventing replies or conversations.
- New publication or editorial states, assignment workflows, or permissions.
- Full-text search, search infrastructure, and personalized ranking.
- A new contributed-to collection combining every edit, comment, and
  ownership relationship. Preserve the current meaning of My documents.
- A redesigned editor, draft preview, or proposal review experience.
- A telemetry platform, engagement scores, streaks, or contribution rankings.

## 4. Current implementation constraints

At preparation time:

- `/` redirects to `/documents`; `DocumentList` restores a locally saved
  section and otherwise defaults to My documents.
- My documents uses the current ownership/creator association. It does not
  mean every document the user has edited or commented on.
- The library's search filters document titles in the fetched list.
- Recently changed sorts document `updatedAt` values in the browser. The
  list does not identify the latest revision's actor or change summary.
- Drafts of new documents and drafts targeting existing documents are
  retrieved through separate paths. A draft can target multiple documents.
- Draft visibility is scoped to the assigned user. Active drafts may exist
  before candidate content or a preview is available.
- Saved edits are private to their user. Document summaries expose a
  `hasSavedEdits` flag but not their update time.
- Pending comments returns open published comments on the user's documents
  or authored by that user elsewhere. Its broader All documents scope is
  also available. Draft comments are a separate workflow.
- Watching currently returns an empty collection by construction.

Reuse these capabilities where appropriate. Home requires summary data that
the current document list does not provide; rearranging that list alone is
insufficient. Existing PRDs describe other work that may still be proposed;
this reorganization must work with the actual implemented workflows.

## 5. Navigation, entry points, and search

Use the following grouped navigation in the Home, Your work, and document
library shell:

| Group     | Destinations                                                                  |
| --------- | ----------------------------------------------------------------------------- |
| Primary   | Home; Your work                                                               |
| Documents | All documents; My documents; Recently changed                                 |
| By type   | Available document types, including Components, Definitions, and Style guides |

Respect the existing document-type availability controls. Do not expose
disabled types or duplicate Style guides in another navigation group.

Route behavior:

- `/` becomes authenticated Home. The brand links to Home.
- Successful sign-in without an explicit return destination goes to Home.
  Preserve valid explicit return destinations and existing verification flows.
- `/documents` remains the document library, defaulting to All documents for
  a new user. Existing document, editor, draft, history, and review links
  continue to work.
- `/work` opens the full personal work view described in section 7.
- Library and work selections are represented in the URL so refresh,
  browser Back, and shared/bookmarked collection links are predictable.
  Choose query parameters consistent with the existing router.
- Stored library preferences may restore a library view when no explicit
  view is supplied, but must never replace Home or override URL state.
- Map stored My drafts and Saved edits selections to Your work; map Pending
  comments to Discussions. Discard the obsolete Watching selection with a
  safe library fallback. Preserve unrelated local settings.

Home retains a clearly labeled **Search documents** field and the existing
**New document** menu with manual and AI-assisted creation choices. Search
submits to the document library and carries the query in the URL. Search
from Home covers published document titles across All documents, not only
the few Home rows or the user's own documents. Keep the query visible and
editable in the library. Search within an explicitly selected library
collection may retain that collection's scope.

This release promises title search only. Do not imply that unpublished
content, document bodies, or comments are searched. Perform filtering before
pagination/limits so matching documents are not lost outside a fetched page.

## 6. Home composition and visual hierarchy

Desktop structure:

```text
Application header: NucleusB                              Account
Navigation       Home                             New document
                 Search documents

                 Continue your work             All your work
                 [unfinished work item]
                 [unfinished work item]
                 [unfinished work item]

                 Recently changed          Your discussions
                 [published document]      [open comment]
                 [published document]      [open comment]
                 [published document]      [open comment]
                 View all changes          View all discussions
```

Keep the existing product identity, typography, blue accent, and restrained
list styling. Use section headings and spacing to establish the hierarchy;
do not add dashboard statistics or large summary cards.

At desktop widths, the lower columns are approximately two-thirds Recently
changed and one-third Your discussions. At narrow widths, stack Continue
your work, Recently changed, then Your discussions. Navigation must reflow
or collapse without pushing content offscreen. Keep search, creation, and
all three destinations available on small screens.

Home shows at most three work items, five recently changed documents, and
three discussions. These limits keep a large backlog from hiding community
activity. Full-list links remain available whenever the section has items;
do not hide them merely because the preview limit is not exceeded.

## 7. Continue your work and the full work view

### Work item identity

Work items represent resumable work, not copies of published document rows.

| Kind               | Identification                                                               | Primary action                                     |
| ------------------ | ---------------------------------------------------------------------------- | -------------------------------------------------- |
| New-document draft | Draft subject or candidate title; New document draft label                   | Review draft when reviewable; otherwise Open draft |
| Revision draft     | Target title or draft subject; Draft revision label; target document context | Review draft when reviewable; otherwise Open draft |
| Saved edits        | Published document title; Saved edits and Private labels                     | Resume editing                                     |

Use a readable fallback such as Untitled draft when a usable title or
subject is absent. Draft IDs may remain available in detail views but are
not the main Home label.

Deduplicate drafts by draft identity across new-document and existing-target
queries. A multi-document draft appears once and indicates how many
documents it targets. Mixed create/update drafts use a Draft with N
documents label and expose their target context in the full work view.
Distinct drafts targeting the same document remain distinct. A draft and
saved edits for the same document are also distinct; do not silently choose,
merge, or discard either source of work.

### State and visibility

Show the kind of work independently from its current workflow state. Map
existing review states to understandable labels:

| Existing state                | Display label             |
| ----------------------------- | ------------------------- |
| `drafting`                    | AI agent is revising      |
| `awaiting_review`             | Ready for your review     |
| `changes_requested`           | Waiting for your AI agent |
| `saved`                       | Saved                     |
| `approved`                    | Approved                  |
| No review state/candidate yet | Waiting for your AI agent |

An unknown state must have a safe Open draft destination rather than a
fabricated ready-to-review label. Do not present a review action when the
current workflow has no reviewable candidate. Approved work still opens the
existing review/publication flow; Home does not publish directly or bypass
its checks.

Label saved edits Private. Provide concise visibility wording for drafts
consistent with their actual assigned-user access; do not infer visibility
merely from the word draft. Draft feedback remains within its draft preview
and does not appear among published discussions.

### Inclusion, ordering, and actions

- Include all active drafts assigned to the current user, including drafts
  of someone else's document and drafts without a candidate. Use the existing
  active-status and expiration rules.
- Include the current user's saved edits for available published documents.
- Exclude expired, cancelled, committed, and otherwise terminal drafts.
  Submitted proposals follow their existing review workflow and are not
  mislabeled as editable active drafts.
- Order reviewable `awaiting_review` and `approved` drafts first, then all
  other work. Within each group use the work's most recent persisted update,
  descending, with a stable identity tie-breaker.
- A draft's update time includes its latest candidate and workflow changes;
  saved edits use their own saved timestamp. Do not use the published
  document's update time as a substitute.
- Show relative update times with an accessible exact timestamp.
- Home actions open the appropriate existing draft or editor destination
  directly, rather than requiring a detour through the published document.

**All your work** opens `/work`, defaulting to **In progress**. This view
contains the complete unfinished-work list, with All work, Drafts, and Saved
edits filters. A separate **Discussions** view contains the full published
comment collection. Persist these selections in the URL.

Retain existing detailed draft actions, saved-edit discard behavior, and
applicable Publish all drafts behavior in the relevant full/detail views.
Keep destructive and bulk publication actions out of the Home preview.
Open proposal counts and review links on document pages remain available.

## 8. Recently changed

The initial release is a list of recently published documents, not a complete
event feed. Show one row per document using its latest published revision.
Include the user's own publications and other people's publications. Default
to All documents; offer a My documents filter using the existing ownership
semantics. The filter changes this section only.

Each row includes:

- Current document title and document type.
- Whether this is a new document or a published revision.
- Actor and time from the actual publication/revision record.
- The recorded change summary, when available, as secondary text.
- Version number as secondary metadata and a link to document history.
- A primary link to the current published document.

Order by latest publication time descending, with a stable document identity
tie-breaker. Document metadata changes, private saved edits, draft uploads,
draft comments, and unaccepted proposals must not move a document to the top
or appear as published activity. An open published comment also does not
change this section's order; it belongs in Discussions for this release.

Use actual attribution. The document owner, proposal author, accepting user,
and publishing actor are not necessarily the same person. Preserve available
contribution credit while identifying the publication actor accurately. If
historical attribution is unavailable, use neutral wording such as Published
a revision without an invented name. Never generate a change summary merely
to fill the row; omit missing summary text.

**View all changes** opens the full Recently changed library view with the
same publication ordering and selected scope. Pagination or Load more must
continue from that order. The illustrative comment events in the earlier
mockup are deferred; they are not required to implement the selected layout.

## 9. Your discussions

Replace the user-facing Pending comments label with **Discussions**. This is
a presentation change, not a new comment state or a requirement to rename
the existing API route.

Home includes open published comments on the user's documents or authored
by the user on other documents, matching the current personal collection.
Deduplicate a comment that qualifies by both relationships. Exclude draft
comments, closed comments, and comments on unavailable documents.

Each preview includes the document title, comment author, a short plain-text
excerpt, time, and relationship context: **On your document** or **Your
comment**. Prefer On your document when both apply. Use newest comment
creation time first with a stable comment identity tie-breaker, matching the
existing collection rather than implying unsupported reply activity.

**Read discussion** opens the published document at the exact comment.
**View all discussions** opens Your work's Discussions view. Retain the
existing personal/All documents scope choice there, including the ability to
find feedback on shared style guides. Keep existing authorized Close actions
and closed-comment history behavior in the full/detail views.

Do not label all open comments Needs your attention, Unread, or Waiting for
you. Do not invent reply counts, reviewer replied labels, or unread dots. Counts,
if displayed, describe open comments rather than assigned tasks. An open
comment is not itself unfinished document content.

## 10. Document library behavior

The library is the place to browse published documents. Preserve title,
type, ownership, current version, and access to history. Keep comment and
proposal metadata secondary to the title.

Do not list unpublished new-document drafts as published documents or
include them in document counts and title search. A document with a private
draft revision remains a normal published library row. It may show a compact
personal You have work in progress link to the appropriate work view, but
must not be restyled as though the published document itself were a draft.

My documents retains its current ownership meaning. Do not silently broaden
it to include every document where the user has left a comment or prepared a
revision. Type collections remain filters on published documents.

## 11. Data, refresh, and implementation boundaries

Provide bounded, server-filtered summaries for Home and the full lists.
Reusing or extending existing routes, or adding a small Home summary route,
is an implementation choice. Required capabilities are:

- A unified current-user work list with stable kind/identity, title/subject,
  target count/context, real workflow state, review availability, update time,
  and an appropriate destination.
- Published document summaries with latest published revision time, actor,
  version, optional change summary, and document type.
- Personal discussion summaries with comment identity, author, excerpt,
  document context, relationship, creation time, and destination.
- Title search, scope filtering, ordering, and pagination applied before
  preview/full-list limits. Full lists must not stop at the current library's
  initial fetch size.

Derive these summaries from the existing draft, candidate, saved-edit,
document revision, and comment records. Do not introduce a generic activity
event store solely for this release. Do not return unpublished Markdown,
transfer credentials, or saved-edit bodies in summary responses. Counts are
optional; if shown, return accurate totals rather than treating a truncated
preview length as the total.

Scope private reads on the server to the authenticated user. Account switches
must clear or isolate cached personal work and discussion data. Published
queries continue to honor existing visibility, deletion, and hidden-document
rules. Direct action destinations recheck normal authorization and state.

Refresh on entry and window focus. Invalidate the relevant summaries after
save, draft creation/update, publication, proposal submission, discard,
expiration, and comment closure. While active drafts are displayed, retain
the existing approximately five-second draft refresh behavior so agent work
appears without a manual reload; no WebSocket requirement is introduced.
Publication or discard removes the corresponding unfinished work after
success. If an item becomes unavailable between display and click, show a
recoverable explanation and refresh the list.

## 12. Empty, loading, error, and accessibility states

Each Home section loads and fails independently. A failed work request must
not hide published changes or masquerade as No unfinished work. Preserve
usable loaded content during refresh; provide a local retry for failures.

- Empty work: **No unfinished work.** Retain the normal New document action
  and let community content remain visible; do not reserve a large empty box.
- Empty recent activity: **No published documents yet.** For a filtered
  collection, say **No published changes in this collection.**
- Empty discussions: **No open discussions on your documents or comments.**
- No title-search matches: show the query, a concise no-results message,
  and a way to clear or edit it.

Use semantic headings, navigation links, labeled search and filters, visible
keyboard focus, and working skip-to-content behavior. Long titles and
excerpts must wrap or truncate with an accessible full value. State cannot
depend on color alone. All essential actions remain available without hover.
Verify the stacked layout at 320px and the two-column layout at desktop
widths without horizontal page scrolling or overlapping controls.

## 13. Acceptance criteria and validation

1. Sign-in without a return destination and the brand lead to Work First
   Home. Explicit return URLs, direct document routes, refresh, and Back
   navigation continue to work. Legacy local preferences cannot replace Home.
2. Home displays the three sections in the specified hierarchy and limits.
   On small screens they stack in the specified order with usable navigation.
3. New-document drafts, existing-document revisions, mixed/multi-document
   drafts, and private saved edits have accurate kinds and destinations.
4. A multi-target draft appears once; separate drafts and saved edits for
   the same published document remain distinguishable. Work on someone
   else's document is included when assigned to the current user.
5. Candidate-free drafts are visible with a truthful waiting state. Review
   and approved states are accurately labeled and ordered. Expired and
   terminal work is excluded. No Home action bypasses existing review or
   publication checks.
6. Resume editing restores the correct saved edits. Saving, publishing,
   submitting a proposal, discarding, and agent progress update the summaries
   without creating duplicate or stale work items.
7. Recently changed uses actual latest publication records, one row per
   document, with correct attribution and optional real summaries. Test a
   case where owner, contributor, and publishing actor differ.
8. Private saves, draft uploads, comments, and unaccepted proposals do not
   appear as publications or alter publication ordering. Missing historical
   metadata receives truthful neutral presentation.
9. Home discussions match the personal published-comment scope, use accurate
   relationship labels, and deep-link to the correct comment. Closure removes
   the comment from the open collection; draft feedback stays in draft review.
10. Full work views retain applicable existing draft, saved-edit, and bulk
    publication actions. Full Discussions retains its broader collection
    filter and current comment permissions. Full lists support continuation.
11. Home title search finds a published document outside the initial fetched
    page and opens the library with the query intact. Search does not expose
    draft content or misrepresent My documents as all contributed-to content.
12. Server authorization and account-switch tests prevent another user's
    private work, counts, or excerpts from appearing. Deleted/unavailable
    targets and obsolete saved navigation states recover cleanly.
13. Independent loading, partial failure/retry, empty collections, long
    content, narrow layout, keyboard use, and exact timestamp access work.

Use focused API integration tests for aggregation, deduplication, scopes,
publication ordering, pagination, and isolation. Use browser tests for the
returning-contributor workflow, sign-in/return navigation, actionable work
states, search, and responsive accessibility. Run the repository's applicable
format, lint, type, unit, integration, browser, and build checks during
implementation. This PRD does not require those application checks merely
to add the specification.

## 14. Implementation sequence and later evolution

1. Add or extend the required summary contracts and server queries. Establish
   work identity, actual publication metadata, and discussion relationships.
2. Extract reusable work, recent-publication, and discussion sections. Keep
   Home previews and full-list views on the same inclusion and ordering rules.
3. Implement the Work First Home shell, grouped navigation, full Your work
   views, title-search handoff, and login/brand entry-point changes.
4. Map existing library preferences, preserve existing detail actions, and
   connect refresh/invalidation and independent section states.
5. Verify the acceptance criteria and update relevant navigation guidance.

Evaluate the first release through early-user feedback and observation:
can people resume the correct work, understand what is already published,
notice other contributors' revisions, and find discussion on shared guides?
These are product outcomes, not a requirement to add analytics infrastructure.

Later, Community First can promote Recently changed to the leading column
and move Continue your work alongside it. That change should reuse these
sections and their data. Following, richer comment activity, categories,
tags, and explicit review requests remain separate product decisions rather
than prerequisites for the home page reorganization.

## 15. Implementation references

- [Current document library and draft lists](../apps/web/src/features/documents/pages.tsx)
- [Current pending-comment collection](../apps/web/src/features/documents/PendingComments.tsx)
- [Saved-edit workflow](../apps/web/src/features/documents/SavedEditsPanel.tsx)
- [Application routes and header](../apps/web/src/app/App.tsx)
- [Authentication navigation](../apps/web/src/features/auth/pages.tsx)
- [Persisted library selection](../apps/web/src/lib/local-state.ts)
- [Document and draft summary routes](../apps/api/src/modules/documents/routes.ts)
- [Published comment routes](../apps/api/src/modules/comments/routes.ts)
- [Shared contracts](../packages/contracts/src/index.ts)
- [Database models](../packages/database/prisma/schema.prisma)
- [Draft comment semantics](PRD-015-comment-logic-for-drafts.md)
