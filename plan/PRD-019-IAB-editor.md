# PRD-019: Link-authorized IAB draft editor

Status: implemented

Prepared: 2026-10-27

Implemented: 2026-10-27

## 1. Summary and product decision

Let a human edit a Biotic draft inside an in-app browser (IAB) without signing
that browser into a Biotic account, while an agent revises the same saved draft
through MCP and HTTP transfers. A reusable editing
link grants access to one draft's collaborative workspace: rendered MyST,
source editing, managed asset uploads, draft comments, and repeated revision.

The editing link cannot publish content, accept a revision, or send a change
proposal to another reviewer. Those actions remain on a separate review page
that requires account login and the existing authorization checks. The IAB
workspace contains no Publish, Accept revision, or Send proposal button.

The chosen experience is **collaborate through the draft link; log in to
make the result visible through the normal publication or proposal flow**.
Possessing the link already permits reading and editing the unpublished
draft. Sharing the link is therefore a deliberate delegation of draft access,
not a claim that the draft is invisible to every other person.

Two product decisions are fixed:

- Attribute link-authorized edits and comments to the assigned draft editor,
  visibly labeled **via draft link**. The individual human or agent operating
  the browser is unverified.
- Editing links remain valid until the draft is accepted, discarded, or the
  link is revoked. They have no independent time-based expiry. An explicitly
  configured draft expiry still ends access. Browser sessions may expire
  independently; a valid link opens a new session without account login.

## 2. Problem

Biotic currently renders an agent's draft on an authenticated browser review
page. Users must either switch between their signed-in browser and the agent
conversation, or sign into the agent's IAB. Signing into an agent-controlled
browser gives that browser the account's normal web authority, including
actions that should remain outside the draft editing loop.

A read-only preview would let the agent inspect rendering, but would still
force the human to leave the IAB to edit source or leave feedback. The required
feature is a complete draft workspace with limited authority, not only a
rendered preview.

The application need not identify which browser is an IAB. The same editing
link must work in an ordinary browser. Its permissions depend on the
credential presented, not a user-agent string or a claim that a click came
from a human.

## 3. Goals and scope limits

### Goals

- Keep rendering, source editing, asset upload, commenting, and iteration
  beside the agent conversation without account login.
- Let the human workspace and existing agent tools operate on the same
  revisioned draft and comment state.
- Preserve full supported MyST rendering, including installed viewers and
  their private draft inputs.
- Enforce the boundary between draft collaboration and acceptance on the
  server, including direct API calls.
- Preserve concurrent changes, comment provenance, and exact-revision review.
- Make delegated access understandable, durable, and revocable.

### Outside this release

- Publishing, accepting, or sending a proposal using a draft-link credential.
- Anonymous creation of new drafts, target documents, or account grants.
- Account, ownership, assignment, sharing-policy, or viewer-installation
  administration through the workspace.
- Live multi-cursor editing, CRDTs, or a new WYSIWYG editor.
- New threaded replies, mentions, or reopening of closed comments.
- A requirement for an MCP App, a particular agent host, or host-specific
  browser automation. PRD-014 remains a separate proposed integration.
- A technical guarantee that a user cannot log into an IAB. Discourage that
  practice and provide a separate review destination; do not detect or block
  login based on browser identity.
- Automatically exposing private AI-context archives, other drafts, or
  unrelated documents through the editing link.

## 4. Current implementation and related requirements

At preparation time, the working tree contains these useful building blocks:

- `Draft`, `DraftDocumentTarget`, `DraftDocumentCandidate`, and
  `DraftDocumentRevision` represent the shared workspace and saved history.
- Document writes use revisions and ETags; draft state also has a
  `workspaceRevision`, `previewRevision`, and feedback sequence.
- MCP tools open drafts, stage source/assets over HTTP, and submit changes
  for review. Submission does not itself publish.
- `draftFromBearer` authenticates the existing agent transfer credential;
  `draftForBrowser` requires a web principal and the assigned editor.
- `/editorial-drafts/:id/preview` and its editing/comment routes require
  account login. The page also offers save, discard, and acceptance actions.
- Draft comments contain inherited snapshots, author identities, row
  versions, anchor evidence, permanent closure, and merge provenance.
- `acceptDraft` checks the workspace revision and uses the authenticated
  review flow to publish owned targets or propose other targets.

Extend these services rather than creating an independent document store.
The existing agent transfer bearer must not become the browser editing link.
Opening the IAB must not replace that bearer or interrupt agent transfers.

This PRD extends PRD-012's preview workflow and supersedes its requirement
that draft collaboration always use an authenticated browser. Preserve
PRD-015's comment authorship, permanent closure, and merge rules, PRD-016's
MyST support profile, and PRD-018's installed-viewer rules. This feature does
not make proposed integrations in other PRDs prerequisites.

Relevant implementation areas:

- [Draft services](../apps/api/src/modules/protocol/service.ts)
- [Agent transfer routes](../apps/api/src/modules/protocol/routes.ts)
- [Browser draft routes](../apps/api/src/modules/editorial/routes.ts)
- [MCP tools](../apps/api/src/modules/mcp/routes.ts)
- [Principal model](../apps/api/src/auth/principal.ts)
- [Draft editor UI](../apps/web/src/features/editorial/pages.tsx)
- [Draft comment merge](../apps/api/src/modules/comments/drafts.ts)
- [Database models](../packages/database/prisma/schema.prisma)

## 5. Authority model

Introduce a distinct `draft-workspace` principal. It identifies the authorized
draft, link grant, browser session, assigned editor, and access channel. It
must not satisfy `webPrincipal` or inherit account scopes merely because it
records the assigned editor's user ID.

| Operation                                                              | Editing link                                         | Authenticated review/account flow       |
| ---------------------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------- |
| Read current draft source, rendering, and authorized base diff         | Yes                                                  | Existing permissions                    |
| Read draft-local comments and their history                            | Yes                                                  | Existing permissions                    |
| Save source and upload managed draft assets                            | Yes                                                  | Existing permissions                    |
| Add general or anchored draft comments                                 | Yes                                                  | Existing permissions                    |
| Edit comment wording                                                   | Assigned editor's existing author permissions        | Existing permissions                    |
| Close draft comments, including inherited copies                       | Assigned editor's existing local closure permissions | Existing permissions                    |
| Save for later or prepare the current draft for review                 | Yes; no external visibility change                   | Existing permissions                    |
| Publish, accept a revision, or send a change proposal                  | No                                                   | Login and existing permissions required |
| Change published content, main comments, or published history directly | No                                                   | Existing permissions                    |
| Discard the draft, reassign it, manage owners, or manage editing links | No                                                   | Login and existing permissions required |
| Browse unrelated private content or mint broader credentials           | No                                                   | Existing permissions                    |

Limit the grant to the draft's existing target set. Source paths, document
IDs, asset names, comment IDs, or claimed user IDs in a request cannot expand
that set. An editing link does not change ownership or bypass proposal review.

Preparing for review means validating and normalizing draft content and
recording a reviewable revision. It creates no proposal, publication, or
human approval. Keep the agent's existing `draft_submit_change` operation
available with that meaning.

## 6. End-to-end experience

1. The user or authorized agent creates/opens a draft through the existing
   authenticated or MCP workflow.
2. The agent receives a `workspaceUrl` and a separate authenticated
   `reviewUrl`. If its host provides an IAB, it proactively opens the exact
   workspace URL in a visible tab without waiting for a preview request or
   confirmation, unless the user has opted out. It reuses the same draft's
   tab after revisions without reloading or replacing it, preserving unsaved
   user edits. Without an IAB, it provides a clickable workspace link in chat.
   It never opens the account-only review URL in the IAB or asks the user
   to sign into that browser. Authorized account clients can also issue
   editing links through the API; review pages have no link-management panel.
3. The workspace renders all available candidate documents. It supports
   source editing, base comparison, asset upload, viewer insertion, and the
   existing draft comment controls.
4. The human edits or comments in the IAB. Whenever the agent resumes, it
   retrieves the latest manifest, current source, and comments through MCP/HTTP
   before planning or writing, even if the user does not mention their saved
   changes. The agent preserves those revisions and addresses the feedback.
   Beyond opening/showing the workspace for the human, agents do not operate its UI.
   Agent progress, accomplishments, and questions go in chat. Draft comments
   remain the user's feedback inbox; comment mutations require an explicit
   user request for that comment action. This instruction policy does not
   remove the workspace's human editing/commenting capabilities.
5. Saving edits can repeat without leaving the IAB, publishing anything, or
   obtaining a new editing link. Agent submission uses MCP; there is no
   separate prepare-for-review button in the workspace notice.
6. When ready, the workspace shows the publication review URL as plain text
   with a copy icon, never a clickable review link. The user copies it into
   a separate browser where they are signed in as themselves. The notice's
   **Why a separate browser?** link opens the public agentic policy in a separate tab, explaining
   human responsibility for agent work and preventing agentic churn.
   The review destination requires login when necessary
   and performs the normal draft authorization check.
7. The authenticated review page loads the current saved revision and offers
   the existing publish/propose/accept controls. It does not act automatically
   because the user followed the link or logged in.
8. Acceptance ends link access. Discard, configured draft expiry, and explicit
   revocation also end access. Link expiry/revocation never discards content.

Links must work before the first agent submission. For an update target
without a candidate, show its authorized base and permit saving the first
candidate. For a new target, show an empty editor. Do not create a live
Document merely to render or edit a new-document draft.

## 7. Workspace interface

Reuse the existing editor, MyST rendering components, viewer host, source
mapping, and comment cards. Separate the workspace shell and its authority
from the authenticated review shell.

The workspace shows:

- Draft title, target selector, current saved revision, save state, and errors.
- A persistent notice: **This is a preview of your agent’s draft. These changes
  aren’t live yet, and publishing isn’t available in the agent browser. To
  review and publish these changes, copy the URL below and open it in a separate
  browser where you’re signed in to your own account. Why a separate browser?**
  The final question links to the public agentic policy.
- Rendered, source/edit, and base-diff views appropriate to each target.
- Managed asset upload/insertion and installed-viewer selection under the
  existing supported-format and upload limits.
- General and selection-anchored comments, origin labels, closed-history
  filtering, and permitted wording/closure actions.
- Clear distinction between local unsaved text and server-saved revisions.
- A source-save action and the separate review destination as copyable plain
  text with a copy icon, rather than a clickable link.

Do not show Publish, Accept revision, Send proposal, Discard draft, account
navigation, or an inline login prompt in the workspace. Keep published/base
content read-only. Ordinary document links do not carry the editing credential
or automatically authorize access to their destinations.

Even if the browser already holds a Biotic account session, the workspace
continues using its draft capability. It must not silently gain account
controls, record edits as authenticated web actions, or fall back to account
authority after revocation. The separate review page may use an existing
account session; this feature does not prevent that browser from logging in.

## 8. Link issuance, sessions, and revocation

The product's “pre-signed URL” is a bearer editing capability. Prefer a
cryptographically random opaque secret backed by a server-recorded grant;
a self-contained signed URL is not required. Store only a hash of the raw
link secret, with the draft, issuing authority, issue time, and revocation
state. Do not place the existing MCP or draft-transfer token in the URL.

Only an authenticated assigned editor or an already-authorized agent may
issue a link. A link holder cannot create another independent grant, extend
the target set, or grant access to another draft. Reopening the original URL
is allowed and creates an independent browser session under the same grant.

Links have no independent expiry timer. On every authorized operation,
validate the grant and current draft state, including any explicit draft
expiry. For an agent-issued link, retain its issuing MCP grant as revocation
provenance; revoking that delegation also revokes its child workspace grants.
Ordinary OAuth access-token expiry, transfer-bearer expiry, and credential
renewal do not expire an already-issued editing link.
Disabling the assigned account or reassigning the draft invalidates existing
workspace grants. Ownership changes must invoke the existing draft access
and comment-propagation policy checks, never silently upgrade permissions.

Provide authenticated API operations to list non-secret grant metadata, revoke a
specific link, revoke all links, and issue a replacement. Do not show a grant
management panel on draft review pages. Revocation ends all
browser sessions derived from the revoked grant. It takes effect on the next
request, not only when a session cookie expires. A raw secret cannot be
recovered from its stored hash; issue a new grant when an authorized client
needs a new URL. Issuing another grant must not invalidate existing links.

Use a minimal bootstrap page to exchange a fragment-carried secret for a
workspace session, then remove the secret from the visible URL. Do not redeem
or consume a reusable link on an ordinary GET or link-preview fetch. Keep
secrets out of request URLs, application logs, analytics, error reports,
referrers, and asset paths.

Browser sessions use Secure, HttpOnly, host-only cookies in production and
have an initial eight-hour absolute lifetime. Reopening a still-valid editing
link establishes a new session without login. Expiring a browser session
does not revoke the grant. Multiple tabs, drafts, and agent connections must
coexist without replacing each other's credentials. A workspace session
cannot create an account session or refresh its parent grant.

## 9. Origin isolation and content access

Serve the workspace and its narrowly scoped API on a dedicated origin with
no account-login functionality. Production deployment must configure this
origin explicitly. The workspace API does not authenticate account cookies,
and privileged account routes do not authenticate workspace cookies or link
secrets. Do not scope human account cookies to a parent domain shared with
the workspace.

Use the same approach in local development with distinct origins and scoped
cookie names. Preserve deployment base paths when generating either URL.
Configure CORS, cookie attributes, and request-origin/CSRF validation for the
actual supported topology; CORS alone is not authorization.

Authorize workspace reads for current targets, their draft revision history,
the immutable base needed for comparison, draft-local comments, and the
assets permitted in that draft context. Do not expose the broad account
manifest, arbitrary `permittedContext` documents, private context archives,
unrelated asset IDs, or account/grant credentials in workspace responses.

Private images, attachments, and viewer inputs must resolve through
workspace-authorized endpoints without account login. Preserve managed asset
identity, validation, deduplication, reference rewriting, and immutable bytes.
Do not overwrite an existing asset's bytes or delete assets used by another
revision. Viewer catalog metadata may remain public; private inputs may not.

Keep credentials out of saved Markdown, exported source, directives, and
published references. Use `Cache-Control: private, no-store`,
`Referrer-Policy: no-referrer`, and the existing content-safety controls on
private workspace responses. Render only application-approved code and viewer
bundles. Do not enable arbitrary HTML, document-provided scripts, or wider
network access to make the new surface render.

## 10. Comment permissions, attribution, and propagation

Link activity acts on behalf of the assigned draft editor for draft-local
permissions. It does not verify that person's presence or distinguish a human
from an agent. Record that distinction in storage and display it consistently.

- New comments retain the assigned editor as their delegated author, with
  **via draft link** provenance. Document saves and comment events record the
  workspace channel and non-secret grant/session identifiers.
- Preserve the original author of inherited comments. Link possession cannot
  edit another author's wording. The assigned editor's existing author-only
  wording permission applies even when operating through a link.
- Link holders may permanently close local draft comments using the assigned
  editor's existing local closure permission. Preserve addressed/dismissed
  reasons and distinguish closure attribution from original authorship.
- Any editor able to operate the same link has the same delegated authority.
  Separate browser sessions are audit evidence, not separate verified people
  or separate comment owners. Do not offer an identity picker.
- Editing an account-authored comment through a link records a link-origin
  edit event while retaining its original authorship. Do not rewrite earlier
  events as if they were verified account activity.
- Preserve provenance in API results, browser history displays, agent comment
  reads, and any later promotion to main. Publication must not erase the
  **via draft link** qualification for link-authored activity.

Preserve PRD-015's merge behavior: local edits and closures affect only the
draft until authenticated acceptance. An owner's eligible draft comment
changes may propagate at that boundary; proposal-local comments retain their
existing limited audience and do not automatically become main comments.
Inherited comments cannot be reopened, omitted comments are not deleted, and
source edits do not implicitly close feedback.

No new reply/thread model is required. Back-and-forth discussion uses the
existing comment creation, wording, closure, and anchoring behavior.

## 11. Shared state and concurrent editing

There is one server-owned draft, not separate human and agent branches.
Every save uses the expected document revision/ETag; every comment mutation
uses the existing row-version and anchor-revision checks. Missing write
preconditions must fail rather than imply unconditional overwrite.

Refresh saved content and comments on focus and poll while the workspace is
active, using the existing five-second draft-refresh convention. Use revisions
and feedback cursors to avoid repeatedly transferring unchanged bodies.
WebSockets are not required.

When another participant saves while the local buffer is clean, load the new
revision. When the local buffer is dirty, preserve it and show a conflict
notice with access to the latest source/base for comparison. Do not replace
text silently, discard it on a failed request, or automatically retry a stale
write against a new revision. Preserve local undo state while practicable.

Reconcile comment anchors after source edits. Uncertain anchors remain visible
with their original evidence and current anchor health. Stale selections must
be reselected or explicitly saved as general comments under existing rules.

Human workspace saves must not be mislabeled as an agent upload batch still
in progress. Preparing the current saved workspace for review uses the same
server validation/normalization as agent submission. If normalization changes
source, return the resulting revisions before further writes or review.

All material content, asset-reference, and comment changes advance the relevant
revision state and invalidate any prior approval that no longer represents
the complete reviewed state. Agents must retrieve current source/comments
before revising, including changes made in the IAB since their previous pass.

## 12. Authenticated acceptance boundary

`reviewUrl` contains a draft identifier, not an editing secret, and leads to
the existing authenticated draft review experience. Login alone is
insufficient: enforce the draft's assignment, current target ownership, and
existing publish/propose permissions. A different logged-in account does not
gain access by receiving this URL.

The review page reloads current saved source, assets, comments, and conflict
choices. Following the link never approves a revision. Explain that unsaved
IAB edits are absent; the workspace must prompt the user to save or explicitly
leave them behind before opening review.

Acceptance names the exact workspace revision the user reviewed. Verify the
revision and all applicable comment-conflict versions atomically with the
publication/proposal transaction. If another participant changes the draft,
reject stale acceptance and require review of the latest state. Concurrent
workspace writes must either complete before that accepted snapshot or fail
after the draft becomes terminal; they cannot mutate an accepted result.

The capability cannot create or approve a Change Proposal, create a live
document revision, apply draft comment changes to main, revert published
history, or make a target discoverable through normal document/proposal
lists. This includes comment-only changes. An authenticated send-proposal
action ends the active draft workspace just as authenticated publication does.

This boundary separates credentials and workflows. A user who deliberately
logs into an agent-controlled browser gives it account authority; Biotic
strongly discourages that pattern but does not claim to prevent it.

## 13. Tool and API contract changes

Return distinctly named destinations from relevant draft-opening and
submission results:

| Field               | Meaning                                                              |
| ------------------- | -------------------------------------------------------------------- |
| `workspaceUrl`      | Secret-bearing editing link for the IAB; never an account login link |
| `reviewUrl`         | Authenticated destination for publication/proposal review            |
| `workspaceRevision` | Current saved workspace revision                                     |
| `feedbackSequence`  | Cursor for reading draft comment changes                             |

Authorized `draft_open` and `draft_submit_change` may issue new workspace
grants for their returned links. Ordinary manifest polling does not issue
grants. Keep independent grants valid until an explicit lifecycle event;
repeated tool calls must not disconnect existing IABs.

Remove ambiguous instructions that tell the agent to open the privileged
preview in its IAB. Update tool descriptions, next-action text, generated
authoring instructions, browser labels, and affected tests together. A
retained `previewUrl` field must explicitly identify its destination and
must not silently alternate between authority levels. There is no requirement
to preserve obsolete response fields solely for compatibility.

Provide workspace-specific endpoints for bootstrap/session establishment,
minimal manifest/status reads, source/history/base reads, conditional saves,
asset upload/read, comment reads/mutations, and prepare-for-review. Reuse
central draft validation and mutation services with an explicit authorized
context; do not pass a fabricated web principal to unlock them.

Provide authenticated endpoints for grant issuance/list/revocation and keep
acceptance on the existing privileged path. Return stable errors for invalid
access, expired browser sessions, revoked links, ended drafts, and stale
writes. Error details must not disclose inaccessible draft contents or secrets.

## 14. Failure handling and operational behavior

- A session expiry preserves the unsaved buffer and explains how to reopen
  the original editing link. It does not send the user to account login.
- Revocation, discard, acceptance, or draft expiry disables further reads and
  writes on the next request. Show an access-ended notice without fetching
  protected terminal content. Previously delivered content cannot be recalled.
- Unsaved local work remains available for explicit copy/download after
  access ends; never automatically upload it elsewhere or recreate the draft.
- A failed upload or validation leaves prior saved content intact. Show
  actionable MyST/viewer/asset diagnostics with source context.
- Normal logged-in draft editing remains available when the isolated workspace
  service is unavailable. Do not fall back to a privileged IAB session.
- Apply existing upload limits and bounded rate limits to link exchange,
  saves, comments, and uploads. Log non-secret grant IDs, channel, operation,
  result, and revision for investigation; never log raw credentials or bodies
  merely to trace authorization.

## 15. Acceptance criteria and validation

1. In a fresh browser with no account cookies, opening a valid link supports
   rendering, source saves, asset uploads, viewer inputs, draft comments,
   local comment closure, and repeated preparation for review.
2. New-document and update drafts work before first agent submission.
   Multi-document drafts remain limited to their declared targets.
3. Human IAB edits and comments appear in agent reads; agent updates appear
   in the same workspace. Multiple tabs/connections do not invalidate each
   other's sessions or the existing transfer bearer.
4. The workspace has no publish/accept/propose controls or inline login flow,
   including when account cookies already exist in the browser.
5. Direct attempts with link/session credentials to publish, propose, accept,
   alter main comments, revert, discard, reassign, change ownership, or issue
   grants fail without side effects. Workspace access never falls back to
   account cookies, and privileged APIs never accept workspace credentials.
6. Guessing another draft, document, comment, history revision, or asset ID
   does not expose or mutate it. Private context archives remain inaccessible.
7. Rendering matches the main supported MyST profile, including private
   images, attachment downloads, base comparisons, and installed viewers,
   without login or credentials in document source.
8. Stale source writes, comment writes, and anchors fail safely. Polling,
   session expiry, failed requests, and incoming changes preserve unsaved text.
9. Comments retain inherited authorship and existing wording/closure rules.
   Link activity is consistently labeled via draft link in browser, API,
   history, agent reads, and later promoted comment provenance.
10. Local content/comment changes cause no publication, main comment merge,
    proposal delivery, or normal document-feed/search visibility change.
11. The authenticated review destination requires both login and existing
    draft permissions. Visiting it or logging in causes no acceptance.
12. Acceptance verifies the exact reviewed workspace/comment state. Races
    with source saves, uploads, and comment changes cannot publish an
    unreviewed state or append writes after acceptance.
13. Links survive browser-session expiry and repeated revisions without
    time-based expiry. Acceptance, discard, explicit revocation, configured
    draft expiry, reassignment, disabled accounts, or invalidated issuing MCP
    grants end the applicable access on the next request.
14. Revoking one link ends all its derived sessions without affecting another
    independently valid link. Revoke-all ends every grant for that draft.
    A replacement does not resurrect previously revoked sessions.
15. Bootstrap, cookie/origin isolation, CSRF checks, cache/referrer headers,
    secret redaction, deployment base paths, and clean-browser session renewal
    are covered by integration and browser checks.
16. Existing authenticated review, publication/proposal behavior, draft comment
    merge rules, and MCP transfers continue to work without an IAB.

Use focused service tests for authority and provenance, integration tests for
the permission matrix and transactional races, and browser tests for the full
login-free collaboration loop and authenticated review handoff. Include
negative API tests; absence of buttons alone is not validation.

## 16. Implementation sequence

1. Add workspace grant/session storage, explicit authority types, lifecycle
   checks, revocation controls, and link-origin audit/provenance fields.
2. Refactor shared draft services to accept explicit authorized contexts;
   preserve strict account-only acceptance and independent MCP credentials.
3. Add isolated-origin bootstrap and scoped workspace APIs, asset resolution,
   conditional writes, comment permissions, and prepare-for-review behavior.
4. Extract the reusable draft editor/comment surface and build the limited
   workspace shell with refresh, conflict handling, and recovery states.
5. Add the copyable authenticated review destination and grant-management API. Preserve
   exact-revision review and revoke access atomically at terminal transitions.
6. Update tool results/instructions and deployment configuration; run the
   acceptance checks across new/update, owner/proposal, and multi-target drafts.

Existing drafts and authenticated review URLs remain valid. Grant access only
after explicit authorized issuance; do not backfill editing links or relabel
historical account activity as link-origin. Preserve retained source history,
comment snapshots, and already frozen proposal provenance.

## 17. Implementation notes

Workspace grants and eight-hour browser sessions are stored separately from
account sessions and MCP transfer credentials. Link secrets and session
secrets are stored only as hashes. Each grant has its own host-only cookie;
a non-secret URL selector keeps independent links usable in the same browser.
Draft terminal transitions, reassignment, and account disabling permanently
revoke applicable grants, including across later account re-enablement.

The shared editor runs at the configured isolated workspace origin. It exposes
no account routes or acceptance controls, preserves unsaved source and unsent
comments on access loss, and uses the same source history, MyST/viewer
rendering, comment rules, and publication preconditions as the existing app.
The authenticated review page provides link issuance and revocation controls.

Local development starts the workspace on port 5184. Production configuration
adds a distinct CloudFront hostname and restricts its Caddy routes. The
implementation does not deploy those infrastructure changes. Setup and test
commands are in [development](../docs/development.md#login-free-draft-workspace)
and [deployment](../docs/aws-deployment.md#isolated-draft-editor-origin) notes.

Validation covers API authorization/lifecycle/concurrency, the full clean-
browser editing and review handoff, ordinary account-browser regressions,
and production MyST/viewer rendering with the deployed CSP and base path.
