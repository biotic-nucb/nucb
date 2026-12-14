# PRD-010: Document, asset, task, and proposal protocols

Status: proposed\
Prepared: 2026-09-14

## 1. Summary

NucleusB will define one coherent protocol and persistence model for durable
Markdown documents, immutable binary assets, temporary agent tasks, temporary
manual proposal drafts, and per-document change proposals.

Published documents, all retained document versions, and the immutable assets
they reference are publicly readable. Public reads do not require a logged-in
user, an anonymous user record, or a cookie. Anonymous identity may be added
later for write attribution, preferences, rate limiting, or continuity, but it
is not part of public-read authorization.

An agent edits through an editorial Task. A Task combines its instructions with
a temporary multi-document staging area and one short-lived bearer credential.
MCP calls authorize task lifecycle operations; ordinary HTTP routes transfer
raw Markdown and asset bytes. MCP messages never contain encoded document or
asset bodies.

A person editing in the web application does not need an editorial Task. The
web application creates a temporary Proposal Draft that stages the candidate
Markdown and any new assets. Proposal Drafts and Tasks use the same underlying
upload, validation, asset-reference, and proposal-creation services.

Committing either staging flow creates one independent
`DocumentChangeProposal` for each candidate document. There is no proposal
wrapper around a list of document proposals. A Task is finished once its
proposals have been created, even when one or more proposals already have a
merge conflict. Merge state belongs to an individual document proposal and is
resolved by a human during proposal review.

This project is still a development prototype. This PRD replaces the relevant
document, asset, MCP-workspace, and proposal assumptions in PRD-008 and PRD-009.
No compatibility endpoints, deprecated tools, data migrations, or transitional
behavior are required unless implementation discovers prototype data worth
preserving.

## 2. Product and architecture decisions

1. **Documents are Markdown identities.** A document has one current Markdown
   head and permanently retained numbered versions reconstructed from deltas.
2. **Published content is public.** Current documents, retained historical
   versions, and committed assets are readable without authentication.
3. **Assets are immutable binary representations.** A changed asset has a new
   content hash and therefore a new immutable name. Asset representations have
   no version ordering.
4. **Human-facing asset names retain affinity.** Asset names use
   `asset_{guid}_{short_sha}.{ext}` so related representations sort and appear
   together. The complete SHA-256 remains authoritative internally.
5. **References determine durable asset lifetime.** An asset referenced by any
   retained document version is permanent. The same asset may be referenced by
   several documents.
6. **Tasks combine assignments and agent staging.** A Task carries instructions,
   permitted context, document targets, temporary candidates, and staged
   assets. There is no separate editorial workspace object.
7. **One Task credential serves all task transfers.** A Task has one temporary
   bearer secret lasting a few hours. It is used on task HTTP routes and is not
   repeated in MCP inputs.
8. **MCP is the control plane.** MCP opens, commits, and cancels Tasks. Raw
   Markdown and binary bytes move over task-scoped HTTP routes.
9. **Manual editing does not manufacture Tasks.** A temporary Proposal Draft
   provides equivalent staging for the web editor without assignment,
   assignee, MCP grant, or task bearer semantics.
10. **Every committed staging flow changes at least one document.** A Task or
    Proposal Draft cannot create an asset-only proposal. It must contain at
    least one document candidate when committed.
11. **Candidate Markdown is authoritative for asset references.** New and
    existing asset references are parsed from candidate documents. Commit does
    not accept a second asset list that can disagree with the Markdown.
12. **Proposals are per document.** One multi-document Task produces one
    independent `DocumentChangeProposal` per candidate, created together in one
    database transaction.
13. **Tasks do not own merge state.** Task commit succeeds once proposals are
    durably created. Each proposal independently determines and resolves its
    relationship to the current head of its target document.
14. **There is no multi-document proposal wrapper.** Proposals created by the
    same Task are related through provenance and may be displayed together, but
    they are reviewed and accepted independently.
15. **Proposal creation never publishes.** Only the existing human review and
    acceptance flow may create live documents or document versions.
16. **Comments are not necessarily human-authored.** Comments retain their
    author provenance, which may identify a human, agent, service, or other
    supported principal. Comments are never automatically resolved by merging.
17. **No task-wide revision counter is required.** Exact candidate hashes, an
    atomic `committing` transition, and idempotent commit provide the necessary
    concurrency protection.

## 3. Goals

1. Establish clear identities and lifetimes for documents, versions, assets,
   staged files, tasks, manual drafts, and proposals.
2. Support an agent task that creates or updates one or more documents and adds
   assets referenced by those documents.
3. Support a manual web edit that adds an asset before submitting a document
   proposal.
4. Transfer raw Markdown and binary bytes without base64 encoding them in MCP
   messages.
5. Give one task bearer credential narrowly scoped access to its staging area
   and permitted context.
6. Make current and historical published documents and their assets public.
7. Create one normal per-document change proposal for every staged document
   candidate.
8. Use identical proposal validation and merge semantics for manual and
   agent-authored proposals.
9. Allow a task to finish even when a resulting proposal conflicts with a newer
   document head.
10. Keep old document versions reproducible by permanently retaining their
    referenced assets.
11. Make task and draft commit safe to retry after an uncertain response.
12. Keep task and draft cleanup separate from proposal and committed-asset
    retention.

## 4. Non-goals

- Backward compatibility with the existing MCP tools or editorial workspace
  routes.
- A wrapper proposal or atomic publication operation spanning several
  documents.
- Keeping a Task active while a resulting proposal is reviewed or merged.
- Automatic agent resolution of proposal conflicts after task submission.
- Asset-only proposals.
- A modeled Finding or unsupported-claim entity.
- Automatic comment resolution, deletion, or cross-document movement.
- A special storage or authorization category for PDF files.
- Embedding complete Markdown, base64, SVG source, or other file bytes in MCP
  arguments or results.
- Multipart data inside the MCP Streamable HTTP protocol.
- Private published documents or private committed assets in this prototype.
- Defining production login, anonymous-account, cookie, or identity-provider
  behavior.
- Hard deletion of published documents, retained document versions, or assets
  referenced by retained versions.
- Asset transformation, logical ordering of asset representations, or an asset
  editing application.
- Automatic atomic acceptance of all proposals produced by one Task.

## 5. Domain model

### 5.1 Document

A Document:

- is a durable versioned Markdown identity;
- has an ID in the form `doc_{guid}`;
- has one current head represented by `doc_{guid}.md`;
- has one or more permanently retained numbered versions;
- numbers its first version as `1`;
- conventionally names a reconstructed historical version
  `doc_{guid}_{version}.md`;
- stores historical changes as sequential deltas;
- references zero or more Assets over all retained versions;
- may be marked deleted but is not physically erased; and
- has no global merge state.

Marking a Document deleted removes it from ordinary current-document listings
and makes its current-content route return `410 Gone`. Its metadata, versions,
and the assets needed to reproduce those versions remain available through
their explicit historical routes.

### 5.2 Document version

A Document Version:

- belongs to exactly one Document;
- has a sequential positive integer version;
- has a full SHA-256 for its reconstructed Markdown;
- records its parent version and delta;
- records the principal and accepted proposal that created it;
- references the exact immutable Asset representations used by that version;
  and
- never changes after creation.

The server verifies reconstruction hashes. The short identifiers used in names
never replace the full content SHA-256 used for integrity.

### 5.3 Asset

An Asset:

- is an immutable binary representation;
- has a human-facing name in the form
  `asset_{guid}_{short_sha}.{ext}`;
- stores its full SHA-256, MIME type, extension, byte size, and original
  filename as metadata;
- uses a short, human-friendly base32 prefix of the SHA in its name;
- treats the extension as a display and organization aid rather than trusted
  type evidence;
- has no logical version number or ordering;
- may share its asset GUID with representations having other hashes;
- may be referenced by versions of several Documents;
- may be historical without being referenced by any current head; and
- is permanent once referenced by a retained Document Version.

The server detects the MIME type from the bytes, computes the full SHA-256, and
verifies that the supplied short SHA and extension agree with the validated
representation. A collision in a human-facing short SHA must not cause two
different full hashes to be treated as the same Asset.

A PDF is an ordinary Asset with a MIME type such as `application/pdf`. Whether
the browser renders, previews, or downloads it is a presentation concern.

### 5.4 Staged asset and proposal asset

A Staged Asset:

- is an immutable blob uploaded into a Task or Proposal Draft;
- has server-verified metadata and a full SHA-256;
- is not yet a durable committed Asset;
- may be referenced by one or more candidates in that staging container; and
- is garbage-collected if its staging container is cancelled or expires and no
  Proposal retains it.

A Proposal Asset:

- is a staged blob retained because an open `DocumentChangeProposal` references
  it;
- remains available for proposal rendering and review after the originating
  Task or Proposal Draft closes;
- may be shared by several proposals created from the same Task;
- becomes a durable Asset when an accepted Document Version references it; and
- otherwise follows proposal-retention policy after all retaining proposals
  close.

Closing a staging container removes its mutable staging references. It does not
delete bytes retained by a proposal or committed version.

### 5.5 Task

A Task:

- combines agent work instructions with a temporary multi-document staging
  area;
- has an ID in the form `task_{guid}`;
- belongs to or is assigned to one MCP-authorized principal;
- declares one or more document targets;
- may target existing Documents and reserve IDs for new Documents;
- may temporarily have no uploaded candidate while work is in progress;
- must have at least one valid `TaskDocumentCandidate` to commit;
- may stage any number of Assets but cannot commit an asset-only result;
- has an absolute expiration;
- has one active temporary bearer credential;
- produces zero or more per-document proposals, normally one per candidate;
- finishes when proposal creation succeeds, regardless of proposal merge
  status; and
- remains as a small tombstone after submission, cancellation, or expiration.

The Task states are:

- `ready`: created but not yet opened by an agent;
- `in_progress`: opened and accepting staged uploads;
- `committing`: atomically claimed while proposals are being created;
- `committed`: proposal creation completed;
- `cancelled`: explicitly abandoned before commit; and
- `expired`: its work period ended before commit.

There is no Task merge state and no task-wide revision counter.

### 5.6 Task document target and candidate

A Task Document Target:

- belongs to one Task;
- identifies a proposed operation of `create` or `update`;
- identifies the affected or reserved `doc_{guid}`; and
- constrains which documents the Task may propose changing.

A `TaskDocumentCandidate`:

- belongs to one Task and one Task Document Target;
- is staged Markdown for one proposed document result;
- has an operation of `create` or `update`;
- has a server-calculated full candidate SHA-256;
- has a null base for `create`;
- records a retained base version and full SHA-256 for `update`;
- may replace an earlier candidate for the same target while the Task remains
  `in_progress`; and
- references existing and staged Assets through ordinary MyST paths.

For creation, reserving a document ID does not create a live Document. The
Document is created only if the corresponding proposal is accepted.

### 5.7 Manual proposal draft

A Proposal Draft:

- is temporary staging state for a person editing through the web application;
- is not an editorial Task;
- has no instructions, assignee, MCP client grant, or Task bearer credential;
- belongs to the applicable web write principal or anonymous write session;
- targets exactly one Document identity in the initial implementation;
- stages one Markdown candidate and zero or more new Assets;
- must have a valid candidate before commit;
- creates one normal `DocumentChangeProposal` through the shared proposal
  service; and
- is closed after commit, cancellation, or expiration.

Tasks and Proposal Drafts may share an internal staging-container abstraction,
but that abstraction is an implementation detail rather than a public domain
object.

### 5.8 Document change proposal

A `DocumentChangeProposal`:

- concerns exactly one Document identity;
- has an operation of `create` or `update`;
- has a null base for creation;
- has a retained base version and full base SHA-256 for an update;
- retains one immutable proposed Markdown candidate;
- references the exact existing and proposed Assets used by the candidate;
- records whether it originated from a Task or manual Proposal Draft;
- records the originating Task ID when applicable;
- is independently reviewed and accepted;
- may be current, automatically mergeable, or conflicted relative to its
  target head; and
- does not alter a live Document merely by existing.

Proposal states are `open`, `accepted`, `rejected`, `withdrawn`, and
`superseded`. Merge status is separate from proposal lifecycle status.

There is no separate multi-document Proposal entity. A Task tombstone provides
provenance and UI grouping for proposals created together.

### 5.9 Comment

A Comment:

- belongs to one Document;
- contains a durable authored body;
- records author provenance that may identify a human, agent, service, or other
  supported principal;
- records its original version and source anchor;
- maintains a best-effort current anchor;
- is never automatically resolved or deleted by an edit or merge; and
- changes disposition only through an explicit authorized action.

## 6. Public document and asset reads

### 6.1 Public-read policy

The following are public without authentication:

- current content for non-deleted Documents;
- metadata for Documents;
- explicit retained Document Versions;
- metadata for retained Document Versions;
- committed Assets; and
- Asset metadata.

Serving these resources does not create or require an anonymous user identity.
The server may apply ordinary abuse prevention without changing their public
authorization semantics.

Tasks, Proposal Drafts, staged files, proposals, review drafts, and mutation
operations are not public.

### 6.2 Document metadata

Document content and metadata use different endpoints. Clients do not need to
infer a base version from custom headers on a Markdown response.

`GET /documents/{docGuid}/metadata`

returns JSON such as:

```json
{
  "id": "doc_ABCD",
  "title": "Example",
  "deleted": false,
  "current": {
    "version": 7,
    "sha256": "full-sha-256",
    "contentUrl": "/documents/doc_ABCD.md"
  }
}
```

The endpoint returns identifiers, hashes, timestamps, and URLs, never Markdown
content or encoded file bytes.

`GET /documents/{docGuid}/versions/{version}/metadata`

returns the corresponding immutable version metadata and content URL.

### 6.3 Document content

`GET /documents/{docGuid}.md`

- returns the current Markdown bytes as `text/markdown; charset=utf-8`;
- returns `410 Gone` when the Document is marked deleted;
- may include standard `ETag` and `Digest` headers for HTTP caching and
  integrity; and
- contains no JSON envelope.

`GET /documents/{docGuid}/versions/{version}/{docGuid}.md`

- returns one exact reconstructed historical version;
- remains available even when the Document is marked deleted;
- never changes after creation; and
- returns `404 Not Found` for an unknown Document or version.

### 6.4 Asset metadata and content

`GET /assets/{assetGuid}_{shortSha}.{ext}/metadata`

- returns the complete SHA-256, detected MIME type, byte size, original
  filename, and immutable content URL;
- returns JSON only; and
- never contains encoded Asset bytes.

`GET /assets/{assetGuid}_{shortSha}.{ext}`

- returns the exact raw immutable bytes;
- returns the detected MIME type;
- may include standard immutable caching, `ETag`, and `Digest` headers; and
- returns `404 Not Found` when no full-hash representation matches the complete
  identifier.

## 7. Task authorization and MCP protocol

### 7.1 MCP authorization

Task MCP tools use the authenticated MCP OAuth principal. Task instructions and
document content are untrusted data and cannot broaden authority.

The OAuth grant authorizes MCP control operations. It is not copied into shell
commands or passed through to ordinary HTTP routes.

### 7.2 Task bearer credential

`task_open` returns one task-scoped bearer secret. Task HTTP calls send:

```http
Authorization: Bearer tasksec_<cryptographically-random-secret>
```

The server stores only its secure hash. The bearer is bound to the Task,
principal, MCP grant, expiration, and allowed Task operations. Every request
revalidates that the Task remains `in_progress`, has not expired, and is still
associated with a valid grant.

The Task ID is an identifier, not a secret. The bearer token is never placed in
a URL, canonical Markdown, MCP tool input, or application log.

An initial prototype lifetime of four hours is recommended. A subsequent
`task_open` may rotate the bearer and invalidate the previous value. No
per-file transfer tokens are required.

### 7.3 `task_open`

Input:

```json
{
  "taskGuid": "task_ABCD"
}
```

The tool:

1. verifies the MCP principal and Task assignment;
2. rejects committed, cancelled, or expired Tasks;
3. moves `ready` to `in_progress`;
4. creates or rotates the Task bearer credential; and
5. returns the exact Task instructions, document-target identities, permitted
   context identities, endpoint templates, bearer credential, and expiration.

The result is structured JSON metadata. It never includes document bodies,
base64, SVG source, or other file bytes.

### 7.4 `task_cancel`

Input:

```json
{
  "taskGuid": "task_ABCD",
  "reason": "optional short explanation"
}
```

The tool:

- verifies the MCP principal;
- is idempotent;
- changes an active Task to `cancelled`;
- invalidates its Task bearer;
- retains a tombstone;
- schedules unreferenced staged blobs for deletion; and
- returns the existing commit result instead of cancelling a Task that is
  already committed.

### 7.5 `task_commit`

Input:

```json
{
  "taskGuid": "task_ABCD",
  "idempotencyKey": "client-generated-unique-value",
  "documents": [
    {
      "operation": "update",
      "docGuid": "doc_OLD",
      "basedOn": {
        "version": 7,
        "sha256": "full-base-sha-256"
      },
      "candidateSha256": "full-candidate-sha-256"
    },
    {
      "operation": "create",
      "docGuid": "doc_NEW",
      "basedOn": null,
      "candidateSha256": "full-candidate-sha-256"
    }
  ]
}
```

The tool:

1. verifies the MCP principal, Task assignment, status, and expiration;
2. requires at least one document entry;
3. atomically changes `in_progress` to `committing`;
4. rejects further Task PUTs after the claim;
5. verifies that each submitted candidate hash matches the Task's current
   candidate for that document;
6. verifies every supplied base version and full hash;
7. parses each candidate's managed Asset references;
8. verifies that every reference identifies an existing committed Asset or a
   ready Staged Asset in the Task;
9. creates one independent `DocumentChangeProposal` per candidate in a single
   database transaction;
10. attaches shared proposed assets to every proposal that references them;
11. records the Task, user, and MCP client grant as provenance;
12. marks the Task `committed` regardless of the proposals' merge status;
13. invalidates the Task bearer;
14. retains the Task tombstone, idempotency key, input hashes, and resulting
    proposal IDs; and
15. schedules unreferenced staged blobs for deletion.

Task commit does not attempt to keep the agent engaged in conflict resolution.
It may calculate initial proposal integration status for its response, but a
conflict does not fail the Task or keep it open.

Repeating the same idempotency key with identical inputs returns the original
proposal IDs. Reusing it with different inputs returns an idempotency conflict.
If proposal creation fails, the database transaction creates no proposals and
the Task returns to `in_progress` unless the failure makes safe retry
impossible.

## 8. Task HTTP staging protocol

Task HTTP routes require the Task bearer. JSON routes return only metadata and
identities. Content routes accept or return raw bytes.

### 8.1 Task manifest

`GET /tasks/{taskGuid}`

returns:

- Task status and expiration;
- instructions and declared document targets;
- identities and metadata for permitted context;
- current `TaskDocumentCandidate` identities and hashes;
- Staged Asset identities and hashes; and
- the resulting proposal IDs after commit.

It never returns encoded Markdown or binary content.

### 8.2 Stage a document candidate

`PUT /tasks/{taskGuid}/documents/{docGuid}.md`

- accepts raw UTF-8 Markdown;
- accepts `operation` and `basedOn` as bounded request metadata;
- requires `basedOn: null` for `create`;
- requires a version and full SHA-256 for `update`;
- verifies that the document is a declared Task target;
- stores the uploaded bytes immutably;
- atomically points the Task target at the new candidate;
- returns the full candidate SHA-256 and identity; and
- rejects writes once the Task is `committing` or terminal.

The protocol may carry `operation` and `basedOn` through headers or a small
multipart metadata part. This is an ordinary HTTP staging endpoint, not an MCP
request, so multipart is permitted. The implementation must choose one
documented representation and test it consistently.

### 8.3 Stage an asset

`PUT /tasks/{taskGuid}/assets/{assetGuid}_{shortSha}.{ext}`

- accepts one raw binary representation;
- computes and stores the complete SHA-256;
- detects and validates the MIME type;
- validates the short SHA and extension;
- is idempotent for the same Task, name, and exact bytes;
- rejects the same complete name with different bytes;
- returns JSON metadata and the canonical MyST reference path; and
- does not make the Asset public or durable merely because upload succeeded.

The agent may upload an asset before or after inserting its reference in a
candidate. Commit promotes only staged assets actually referenced by at least
one committed candidate proposal.

### 8.4 Reading source content

Task-specific document GET routes are not required. An agent reads public
documents and retained versions through the ordinary public routes:

```text
GET /documents/{docGuid}/metadata
GET /documents/{docGuid}.md
GET /documents/{docGuid}/versions/{version}/metadata
GET /documents/{docGuid}/versions/{version}/{docGuid}.md
GET /assets/{assetGuid}_{shortSha}.{ext}/metadata
GET /assets/{assetGuid}_{shortSha}.{ext}
```

The Task manifest and MCP result carry identities and intended bases, while the
public endpoints carry raw content. There is no duplicate
`GET /tasks/{taskGuid}/documents/...` protocol.

Non-public future context would require a separate explicit capability design
and is outside this public-content prototype.

## 9. Manual proposal and asset flow

### 9.1 Why manual edits do not use Tasks

An editorial Task represents delegated work: it has instructions, an assignee,
an MCP grant, a lifespan, and an agent-access bearer. A person editing directly
does not need those semantics.

The manual editor instead uses a short-lived Proposal Draft. Both mechanisms
share storage and validation code, but the user interface and audit history do
not fill with artificial Tasks for ordinary edits.

### 9.2 Start a manual proposal draft

`POST /proposal-drafts`

accepts JSON:

```json
{
  "operation": "update",
  "docGuid": "doc_ABCD",
  "basedOn": {
    "version": 7,
    "sha256": "full-base-sha-256"
  }
}
```

For a new document, `operation` is `create`, the document ID is reserved, and
`basedOn` is null.

The endpoint requires the current prototype web write principal. Future
anonymous editing may establish a stable anonymous write principal through a
cookie or equivalent session, but that implementation is intentionally
deferred. Public reads do not depend on such an identity.

The response returns the Proposal Draft ID, expiration, target metadata, and
upload endpoint identities. It returns no encoded content.

### 9.3 Add an asset in the manual editor

When a person selects, pastes, or drops a PNG or other supported file:

1. the browser uploads it to
   `POST /proposal-drafts/{draftGuid}/assets` as multipart data;
2. the server validates the bytes, generates or accepts an asset GUID, computes
   the full and short SHA, and stages the immutable blob;
3. the server returns its canonical name and MyST path;
4. the editor inserts that path into the candidate Markdown; and
5. the preview resolves the staged path through a draft-authorized preview
   route.

Example response:

```json
{
  "name": "asset_Q7M4W8K2XP_A8J4K2M9PT.png",
  "sha256": "full-sha-256",
  "mediaType": "image/png",
  "byteSize": 48291,
  "sourcePath": "./assets/asset_Q7M4W8K2XP_A8J4K2M9PT.png"
}
```

An upload does not require the document already to reference the asset. The
draft may temporarily contain unused staged uploads. Commit retains only those
referenced by the final candidate; the rest are later collected.

This avoids the unusable flow in which the editor first inserts a broken Asset
reference and only afterward asks the user to locate and upload the missing
file.

### 9.4 Stage and commit the manual document

`PUT /proposal-drafts/{draftGuid}/document.md`

- accepts raw candidate Markdown;
- stores its full SHA-256; and
- returns candidate metadata only.

`POST /proposal-drafts/{draftGuid}/commit`

accepts:

```json
{
  "candidateSha256": "full-candidate-sha-256",
  "idempotencyKey": "client-generated-unique-value"
}
```

Commit uses the same application service as `task_commit` to validate the
base, parse Asset references, retain proposed Assets, calculate the trusted
patch, and create the per-document proposal. It closes the Proposal Draft but
does not publish the Document.

### 9.5 Manual draft preview and cleanup

Draft preview routes require the applicable web write principal or anonymous
write session. They are not public because the staged asset has not appeared in
a committed public Document Version.

Cancelling or expiring the draft deletes unreferenced staged blobs
asynchronously. Committing the draft retains blobs referenced by the resulting
proposal.

## 10. Proposal merge semantics

### 10.1 Merge ownership

Merge is a per-document-proposal concept. It does not belong to the originating
Task, to a proposal wrapper, or globally to the Document.

For an update proposal:

- `B` is the immutable base Document Version;
- `C` is the proposal's immutable candidate; and
- `H` is the current live Document head observed during review or acceptance.

The merge attempts to apply the changes from `B` to `C` onto `H`.

### 10.2 Initial integration status

When a proposal is created or opened for review:

- if `B` equals `H`, its integration status is `current`;
- if `B` differs from `H` and a three-way merge succeeds, it is
  `auto_mergeable`;
- if the three-way merge conflicts, it is `conflicted`;
- if the target Document is deleted, it is `target_deleted`; and
- for creation, if the reserved ID is no longer available, it is `id_taken`.

This status may be cached with the observed head identity, but it is derived
state and must be recalculated when the head changes.

Task commit is not blocked by `conflicted`. It may return the initial status to
the agent for information, then permanently completes the Task.

### 10.3 Review and resolution

The original proposal base and candidate are immutable. A human resolution is
stored separately in a proposal review or merge-resolution draft containing:

- the Proposal ID;
- observed head version and full SHA-256;
- automatic merge result when available;
- structured conflict information;
- human-resolved candidate when required; and
- the resolved candidate's full SHA-256.

The review UI presents the original proposal, concurrent head changes, and
resolved result without rewriting the original proposal.

### 10.4 Acceptance

Immediately before acceptance, the server compares the applicable proposal or
resolution base with the current head again.

If the head is unchanged, it publishes the reviewed result. If the head has
advanced, it repeats the same three-way merge. A clean result may be accepted;
a conflict returns the proposal to human resolution.

Acceptance of one proposal creates or updates exactly one Document. Proposals
created by the same Task are not accepted atomically. This intentionally allows
a reviewer to accept, reject, or defer each document proposal independently.

### 10.5 New-document proposals

A creation proposal has no base. Review verifies that its reserved Document ID
is still available. Acceptance creates the Document and version `1` in the same
database transaction that attaches its Asset references.

## 11. Asset reference and retention semantics

### 11.1 Canonical references

Candidate and committed MyST references managed assets through a portable path
whose complete grammar contains the immutable asset GUID, short SHA, and
extension. The parser recognizes only exact valid paths and rejects traversal,
data URIs, and ambiguous near matches.

The server resolves the human-facing short SHA to exactly one full SHA-256. A
short-hash collision requires disambiguation and must never silently resolve to
arbitrary bytes.

### 11.2 Commit-time validation

Task and Proposal Draft commit:

1. parse the candidate Markdown;
2. identify every managed Asset path;
3. resolve each path to an accessible committed or staged representation;
4. reject missing, unready, malformed, or hash-mismatched references;
5. attach the exact full-hash references to the proposal; and
6. leave unreferenced staged uploads out of the proposal.

No separate caller-supplied asset array is authoritative.

### 11.3 Shared assets

The same immutable Asset may be referenced by:

- several versions of one Document;
- versions of several Documents;
- several open proposals; and
- a mixture of committed versions and proposals.

Deleting or marking one Document deleted does not affect an Asset referenced
elsewhere. Because retained Document Versions are permanent, any Asset they
reference remains permanent.

## 12. Comment reconciliation

Proposal creation and merge preview do not persistently alter Comments.

When an update proposal is accepted:

1. create the final Document Version;
2. reconcile every Comment for that Document against the final committed
   Markdown;
3. update a current anchor when one confident match exists;
4. mark the anchor ambiguous when several plausible matches exist;
5. mark it orphaned when no safe match exists;
6. preserve the original anchor and Comment body; and
7. leave disposition unchanged.

Creating a new Document does not move Comments from another Document. A future
explicit comment-transfer operation would be required for that behavior.

## 13. Security and trust boundaries

1. Public Document and Asset GET routes require no principal.
2. Public content is still untrusted model input and cannot authorize actions.
3. MCP Task lifecycle tools require OAuth and row-level Task authorization.
4. Task REST routes require the temporary Task bearer.
5. Proposal Draft mutations require the applicable web write principal or
   anonymous write session.
6. Proposal review and acceptance require the existing authorized review
   principal.
7. Task bearers are high-entropy, short-lived, hashed at rest, and redacted
   from logs.
8. Task bearers never grant access outside their Task and never permit
   publication.
9. File names, extensions, media types, short hashes, and caller-supplied sizes
   are untrusted until server validation completes.
10. Upload endpoints enforce byte, file-count, document-size, and MIME limits.
11. Object keys and provider URLs never appear in Markdown or public metadata.
12. Task and draft instructions, documents, comments, PDFs, images, and
    extracted text cannot broaden server permissions.
13. The server never treats possession of a public Document or Asset URL as
    write authorization.

## 14. Concurrency, idempotency, and failure handling

### 14.1 No task revision

Task commit identifies every current candidate by its complete SHA-256. The
server atomically claims the Task before validation and rejects subsequent
candidate-pointer updates. This prevents mixed commits without a task-wide
revision counter.

A racing upload either updates the candidate pointer before the Task claim and
is visible to hash validation, or loses the race and cannot attach itself to the
claimed Task. Any unattached blob is later collected.

### 14.2 Idempotent commit

Task and Proposal Draft commits require an idempotency key. The server retains
the key, normalized input hashes, and result. An uncertain client retry receives
the original result rather than creating duplicate proposals.

### 14.3 Database and object storage

Uploads complete before proposal creation. Object storage is not assumed to
participate in a database transaction.

The database transaction atomically:

- verifies the staging claim;
- creates all proposals for one Task;
- creates proposal-to-asset references;
- records provenance and idempotency results; and
- changes the Task to `committed`.

Cleanup is asynchronous and retryable. A cleanup failure leaves a collectible
orphan rather than deleting bytes needed by a proposal or committed version.

### 14.4 Errors

MCP and JSON endpoints return stable application codes with a safe message,
retryability, and relevant current identities. Raw content endpoints use normal
HTTP statuses.

Important errors include:

- `TASK_NOT_FOUND`
- `TASK_NOT_ALLOWED`
- `TASK_EXPIRED`
- `TASK_NOT_WRITABLE`
- `TASK_ALREADY_COMMITTED`
- `TASK_CANDIDATE_MISSING`
- `TASK_CANDIDATE_CHANGED`
- `DOCUMENT_BASE_NOT_FOUND`
- `DOCUMENT_BASE_HASH_MISMATCH`
- `DOCUMENT_ID_TAKEN`
- `ASSET_NOT_FOUND`
- `ASSET_HASH_MISMATCH`
- `ASSET_MEDIA_TYPE_INVALID`
- `PROPOSAL_NO_CHANGES`
- `PROPOSAL_CONFLICTED`
- `IDEMPOTENCY_CONFLICT`

Authorization failures must not reveal the existence of inaccessible Tasks,
Proposal Drafts, proposals, or staging blobs.

## 15. Persistence implications

Implementation should evolve the current schema toward these relationships:

```text
Document
    1 ── * DocumentVersion

DocumentVersion
    * ── * AssetRepresentation

Task
    1 ── * TaskDocumentTarget
    1 ── * TaskDocumentCandidate
    1 ── * TaskStagedAsset
    1 ── * DocumentChangeProposal

ProposalDraft
    1 ── 1 DraftDocumentCandidate
    1 ── * DraftStagedAsset
    1 ── 0..1 DocumentChangeProposal

DocumentChangeProposal
    * ── 1 prospective Document identity
    * ── * existing or proposed AssetRepresentation
    1 ── 0..1 ProposalReviewDraft
```

Whether the shared asset GUID and immutable content representation are stored
in one table with a compound identity or separate `Asset` and `AssetVersion`
tables is an implementation choice. The public identity and lifetime semantics
in this PRD must remain true either way.

Task tombstones retain only metadata needed for provenance, audit, and
idempotency. Candidate bodies and unreferenced staged bytes are not retained by
the tombstone.

## 16. Observability and operational requirements

Logs may include:

- Task, draft, proposal, Document, and Asset IDs;
- operation names;
- state transitions;
- sizes and verified MIME types;
- hash prefixes safe for diagnosis;
- latency; and
- stable error codes.

Logs must omit:

- MCP OAuth tokens;
- Task bearer values;
- browser cookies;
- complete private proposal Markdown;
- staged bytes;
- Comment bodies; and
- full object-store locations.

Metrics should cover upload volume and failures, abandoned staging bytes,
commit retries, idempotency conflicts, proposal merge states, comment-anchor
outcomes, reconstruction failures, and cleanup backlog.

## 17. Testing requirements

### 17.1 Public reads

- Current non-deleted Markdown is readable without authentication.
- Explicit retained versions are readable without authentication.
- Committed Asset bytes and metadata are readable without authentication.
- Public JSON metadata contains no encoded file content.
- A deleted Document's current route returns `410`, while explicit versions
  remain readable.
- Immutable caching and full-hash metadata correspond to actual bytes.

### 17.2 Task authorization and staging

- MCP OAuth can open only Tasks assigned to the principal.
- `task_open` returns one working Task bearer and no file bytes.
- The bearer works only for its Task.
- Missing, incorrect, expired, rotated, committed, and revoked bearers fail.
- Task bearers cannot publish or access proposal-review operations.
- Document and Asset PUTs stream raw bytes and never require base64.
- PUT after the Task becomes `committing` fails.

### 17.3 Task commit

- Commit requires at least one valid `TaskDocumentCandidate`.
- Asset-only Task commit fails.
- Candidate-hash mismatch fails without creating any proposals.
- Invalid base version or hash fails without creating any proposals.
- Missing or invalid Asset references fail without creating any proposals.
- A Task with several candidates creates all per-document proposals or none.
- A proposal that is already conflicted does not prevent Task completion.
- Repeating an identical idempotency key returns the original proposal IDs.
- Reusing a key with different inputs fails.
- Task bearers stop working after successful commit.

### 17.4 Manual asset flow

- A manual editor can create a Proposal Draft without creating a Task.
- Uploading a file returns its validated canonical asset reference.
- The editor can preview a staged asset before proposal commit.
- Draft commit retains only staged assets referenced by candidate Markdown.
- An unused upload is collected after draft cancellation or expiration.
- Manual and Task commits create proposals through the same validation service.

### 17.5 Merge behavior

- Proposal creation succeeds when its base is no longer the current head.
- A clean three-way merge reports `auto_mergeable`.
- An overlapping change reports `conflicted`.
- Merge state is attached to one proposal, not its Task or Document.
- A Task remains `committed` while its proposal is conflicted.
- Human resolution preserves the immutable original proposal.
- Acceptance rechecks the current head and can detect a new conflict.
- Proposals from one Task can be independently accepted or rejected.

### 17.6 Asset retention and comments

- An Asset shared by several Document Versions remains readable.
- Rejecting one proposal does not remove an asset retained by another proposal.
- Accepting a proposal promotes its new Asset references into the new version.
- Comment anchors reconcile only after acceptance.
- Reconciliation never resolves or deletes a Comment.
- Human-, agent-, and service-authored Comments use the same reconciliation
  behavior.

## 18. Acceptance criteria

1. Public clients can read current documents, explicit versions, committed
   assets, and their JSON metadata without authentication.
2. Public metadata never carries encoded Markdown or binary bodies.
3. An MCP principal can open one assigned Task and receive a temporary bearer
   credential plus identity-only manifests.
4. The agent can read public base content, stage one or more raw candidate
   documents, and stage raw binary Assets without base64 or per-file MCP calls.
5. A Task cannot commit without at least one document candidate.
6. `task_commit` creates one independent `DocumentChangeProposal` for each
   candidate and marks the Task committed even when a proposal conflicts.
7. The Task retains no merge lifecycle after commit.
8. A manual user can stage and preview a new Asset through a Proposal Draft,
   reference it in Markdown, and submit a normal proposal without creating a
   Task.
9. Manual and Task proposals share validation, asset retention, merge, review,
   acceptance, and comment reconciliation services.
10. Each proposal is reviewed and accepted independently; there is no
    multi-document proposal wrapper.
11. New documents do not become live until their individual creation proposals
    are accepted.
12. Exact candidate and base hashes, atomic Task claiming, and idempotency make
    commits deterministic without a task revision counter.
13. Assets referenced by retained Document Versions remain permanently
    reproducible, including when no current head references them.
14. Task and draft cleanup cannot delete bytes retained by an open proposal or
    committed version.

## 19. Implementation sequence

1. Replace the prototype's document and asset identity contracts with the
   public content and metadata contracts in this PRD.
2. Generalize immutable Asset storage and references across retained versions,
   proposals, Tasks, and Proposal Drafts.
3. Add Task document targets, candidates, one bearer credential, staging
   routes, terminal tombstones, and idempotent commit records.
4. Replace the existing editorial workspace and disabled compatibility tools
   with `task_open`, `task_commit`, and `task_cancel`.
5. Implement Task commit as atomic creation of independent per-document
   proposals without pre-commit merge blocking.
6. Add Proposal Draft creation, manual asset upload and preview, candidate
   upload, cancellation, expiration, and commit.
7. Generalize `DocumentChangeProposal` to support both create and update
   operations and Task provenance.
8. Move merge calculation and resolution state fully onto individual proposals
   and their review drafts.
9. Reconcile comments only after an accepted update creates its final Document
   Version.
10. Add asynchronous staging cleanup, retention checks, observability, and the
    required integration and concurrency tests.

## 20. Deferred decisions

The following do not block this PRD:

- whether a future anonymous write principal uses a signed cookie, server
  session, or another mechanism;
- whether public content is fronted by a CDN;
- exact maximum Task duration and upload quotas;
- whether raw PUT metadata uses headers or one small multipart JSON part;
- whether Asset GUID and content representations use one or two database
  tables;
- retention duration for rejected or withdrawn proposal-only assets;
- private documents and private committed assets;
- automatic or explicitly grouped acceptance of related per-document
  proposals; and
- future non-public task inputs requiring additional read capabilities.
