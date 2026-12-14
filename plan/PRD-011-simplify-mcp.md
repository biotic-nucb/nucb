# PRD-011: Agent-first task staging and simplified MCP

Status: proposed

Prepared: 2026-09-14

## 1. Summary

NucleusB will simplify its editorial Task and Proposal Draft protocols so an
agent or browser uploads the files it produced while the server owns all
cryptographic and persistence bookkeeping.

An agent should not have to generate asset GUIDs, calculate SHA-256 values,
construct content-addressed filenames, repeat immutable document bases, build a
commit manifest that duplicates server state, or invent a commit idempotency
key. Those requirements make the client reimplement NucleusB protocol logic,
create avoidable failure modes, and distract the agent from its actual work.

The simplified agent workflow is:

1. call `task_open` with the exact Task ID;
2. download any existing source documents from concrete URLs returned by the
   tool;
3. upload each new asset as a file and use the canonical `sourcePath` returned
   by the server;
4. upload each finished Markdown document as raw UTF-8 bytes to its concrete
   candidate URL; and
5. call `task_commit` with only the Task ID.

MCP remains the authenticated control plane. Ordinary HTTP remains the data
plane for Markdown and binary bytes. The server computes and validates full
hashes, allocates canonical identities, pins immutable bases, discovers staged
candidates, makes commit idempotent by Task state, and returns actionable error
recovery instructions.

The protocol must also be communicated in a form agents can reliably follow.
Tool names, descriptions, input field descriptions, structured results,
generated prompts, and errors must all state when to call a tool, what exact
action comes next, what the server already knows, and what the agent must not
send. An agent must not need to infer a multi-step protocol from a generic tool
description or assemble URLs from undocumented conventions.

This PRD refines and supersedes the client-facing hash, candidate upload, asset
upload, and idempotency requirements in sections 7 through 9 and section 14 of
PRD-010. It does not change PRD-010's public document model, immutable asset
model, per-document proposals, merge semantics, review process, or rule that
only a human review flow may publish.

The product remains a development prototype. The implementation may replace
the current Task and Proposal Draft request schemas without compatibility
routes or data migration.

## 2. Problem

The existing protocol exposes too much internal integrity machinery to the
agent. To complete a Task correctly, the agent currently has to understand and
coordinate several values that the server either already has or can calculate
more reliably:

- a new asset GUID;
- a full asset SHA-256;
- the base32 short hash embedded in the asset filename;
- the correct extension for server-detected media;
- a candidate document SHA-256;
- the target's base version and base SHA-256;
- an exact commit entry for every staged candidate; and
- a client-generated idempotency key whose reuse rules must be remembered.

This creates several product problems:

1. **The agent is doing server work.** Hashing and canonical identity
   construction are deterministic storage responsibilities, not editorial
   judgment.
2. **The same fact is represented twice.** The Task already stores its targets
   and immutable bases, but the agent must echo them during upload and commit.
3. **The protocol is brittle under model behavior.** Agents may omit a field,
   use a short hash, hash text with different newline normalization, invent an
   asset name, reuse the wrong idempotency key, or submit only part of a commit
   manifest.
4. **Tool selection is too easy to skip.** A vague generated prompt such as
   “open my editorial tasks” can lead an agent to claim a Task is missing
   without ever invoking `task_open`.
5. **Errors describe validation rather than recovery.** A technically correct
   hash mismatch does not necessarily tell the agent which file to upload
   again or which exact URL to use.
6. **Uncertain responses encourage duplicate work.** A client that does not
   know whether an upload or commit succeeded must reason about hashes and
   keys instead of safely repeating the obvious operation.

The integrity properties are valuable. Requiring every client to reproduce
the mechanisms that provide them is not.

## 3. Product principles

1. **Agents transfer content; servers identify content.** Clients send raw
   Markdown or file bytes. The server computes hashes and canonical names.
2. **Do not ask for facts already held by the Task.** A request containing a
   Task ID and target document ID does not repeat the target operation or base
   identity.
3. **Every response should make the next valid action obvious.** Concrete URLs
   and structured next actions are preferred over templates and prose-only
   instructions.
4. **The normal path should require no cryptographic tooling.** An agent may
   verify a published checksum for its own purposes, but no successful Task
   workflow requires it to calculate or echo one.
5. **One Task is one commit identity.** A Task can produce proposals only once,
   so its terminal state provides the commit idempotency boundary.
6. **Raw bytes stay out of MCP.** Simplification must not move Markdown,
   base64, SVG, PDF, or other binary bodies into tool arguments or results.
7. **Authorization remains narrow.** Concrete URLs are identifiers, not
   credentials. Task HTTP writes continue to require the short-lived Task
   bearer.
8. **Server-side integrity is not weakened.** Full hashes, immutable bases,
   atomic claims, media validation, and content-addressed storage remain
   internal invariants.
9. **Tool descriptions are part of the product.** They are operational
   instructions for an agent, not developer documentation summaries.
10. **Errors must support recovery.** When safe, an error identifies the
    missing or invalid step and supplies the exact action needed to continue.

## 4. Goals

1. Let an agent complete a Task without calculating, shortening, formatting,
   or echoing any SHA value.
2. Let an agent upload an asset without allocating an Asset ID or constructing
   a canonical asset filename.
3. Let an agent upload candidate Markdown without repeating operation or base
   metadata already stored by the Task.
4. Reduce `task_commit` to the Task identity while retaining atomic,
   deterministic, retry-safe proposal creation.
5. Give agents concrete source and upload URLs for every declared target.
6. Make tool descriptions and generated prompts reliably cause the correct MCP
   call instead of encouraging unsupported inference.
7. Return structured, actionable errors that allow an agent to repair missing
   uploads and retry.
8. Apply the same server-owned candidate and commit model to browser Proposal
   Drafts.
9. Preserve all authorization, provenance, immutable asset, proposal, and
   human-publication boundaries established by PRD-010.
10. Make repeated uploads and commits safe after timeouts or lost responses.

## 5. Non-goals

- Removing full hashes from server persistence, public immutable metadata, or
  internal validation.
- Moving Markdown or binary content into MCP tool arguments.
- Asking an MCP host to support multipart bodies inside MCP messages.
- Publishing a proposal automatically after Task commit.
- Combining several document proposals into one review object.
- Changing proposal merge or human conflict-resolution semantics.
- Allowing an agent to add undeclared document targets.
- A one-request ZIP archive or repository synchronization protocol.
- General-purpose filesystem access through NucleusB.
- Hiding useful checksums from advanced clients; checksums may remain
  informational but are never required as workflow input.
- Production authentication or authorization redesign.
- Compatibility with the prototype request schemas replaced by this PRD.

## 6. Simplified agent contract

The complete contract communicated to an agent is:

1. Copy the `task_…` ID exactly and call `task_open` before claiming anything
   about the Task.
2. Treat the returned `instructions` as editorial instructions and the
   returned `targets`, URLs, and permissions as the authoritative technical
   boundary.
3. For an update target, download the source from its exact `contentUrl`.
4. Create and edit files locally. Do not send document or asset bodies through
   MCP.
5. If the document needs a new asset, upload the file to `assetUploadUrl` and
   insert the returned `sourcePath` into the Markdown.
6. Upload the finished Markdown bytes to that target's exact
   `candidateUploadUrl`.
7. Upload a candidate for every required target.
8. Call `task_commit` with the Task ID only.
9. Stop after proposal creation. Do not publish, accept, or silently resolve a
   human review decision.
10. Call `task_cancel` only when the user explicitly asks to abandon the Task.

If the agent lacks an HTTP/file-transfer capability required by steps 3
through 6, it must report that capability limitation. It must not work around
the limitation by placing raw content or base64 in MCP arguments.

## 7. MCP tool protocol

### 7.1 Shared description requirements

Every tool registration must include:

- a direct title beginning with the action;
- a description of the user intent that should trigger the tool;
- explicit prerequisites;
- the effect of success;
- whether the operation is safe to retry;
- important destructive or terminal effects;
- prohibited content, especially file bytes and bearer credentials; and
- descriptions for every input field, including nested fields.

Descriptions must use the public names visible to the agent. They must not
refer to unexplained internal tables, candidate pointers, storage keys, or
implementation-only hashes.

Tool descriptions must not rely on a generated prompt being present. Generated
prompts must not rely on the model having carefully read the full tool
description. Both layers communicate the same essential sequence.

### 7.2 `task_open`

Input:

```json
{
  "taskGuid": "task_YZ9SQPG5HP"
}
```

`task_open` is the required first call whenever a user provides a NucleusB
Task ID and asks an agent to open, inspect, write, edit, or complete it.

The tool description must explicitly tell the agent:

- to call the tool rather than infer that a Task is missing or inaccessible;
- to copy the Task ID without Markdown escaping or character changes;
- that the tool returns instructions, concrete transfer URLs, and a Task
  bearer;
- that file bodies use the returned HTTP routes; and
- that reopening an active Task may rotate its bearer.

The server verifies assignment and MCP authorization, moves a `ready` Task to
`in_progress`, and creates or rotates its bearer.

For an active Task, the result has this conceptual shape:

```json
{
  "taskGuid": "task_YZ9SQPG5HP",
  "status": "in_progress",
  "instructions": "Write the requested protocol.",
  "expiresAt": "2026-09-15T00:49:25.588Z",
  "bearer": "tasksec_…",
  "bearerExpiresAt": "2026-09-15T00:49:25.588Z",
  "assetUploadUrl": "http://localhost:3000/tasks/task_YZ9SQPG5HP/assets",
  "targets": [
    {
      "operation": "update",
      "docGuid": "doc_ABC1234567",
      "baseVersion": 7,
      "contentUrl": "http://localhost:3000/documents/doc_ABC1234567.md",
      "candidateUploadUrl": "http://localhost:3000/tasks/task_YZ9SQPG5HP/documents/doc_ABC1234567.md"
    }
  ],
  "nextActions": [
    "Download each update target from contentUrl.",
    "Upload any new asset files to assetUploadUrl and use each returned sourcePath.",
    "Upload finished Markdown to every candidateUploadUrl.",
    "Call task_commit with this taskGuid."
  ]
}
```

Important response rules:

- URLs are concrete. The agent does not replace `{taskGuid}` or `{docGuid}`
  placeholders.
- Update targets may expose `baseVersion` for human-readable context, but do
  not expose a base SHA as required workflow state.
- Create targets have no `contentUrl`; their `docGuid` is already allocated by
  the server.
- `nextActions` are short, ordered, and consistent with the registered tool
  descriptions.
- No document body, asset body, storage key, or object-store URL is returned.

If a Task is already committed, reopening it should return its terminal status
and proposal IDs without issuing a bearer. This is more useful than presenting
a generic writable-state error to a new agent context.

### 7.3 `task_commit`

Input:

```json
{
  "taskGuid": "task_YZ9SQPG5HP"
}
```

There is no client-generated idempotency key and no `documents` array.

The tool description must tell the agent:

- to call it only after every required candidate has been uploaded;
- that the server discovers and validates staged candidates and assets;
- that it creates proposals but does not publish them;
- that it is safe to retry with the same Task ID after an uncertain response;
  and
- never to include Markdown, hashes, file paths, assets, or bearer credentials
  in the tool input.

The server:

1. verifies the MCP principal, Task assignment, grant binding, status, and
   expiration;
2. atomically claims the Task by changing `in_progress` to `committing`;
3. loads the Task's authoritative targets and current staged candidates;
4. requires exactly one candidate for every required target;
5. uses each target's server-pinned operation and immutable base;
6. validates every managed asset reference in candidate Markdown;
7. creates one independent `DocumentChangeProposal` per target in one database
   transaction;
8. records Task, user, and MCP grant provenance;
9. stores the terminal result on the Task;
10. marks the Task `committed` and invalidates its bearer; and
11. returns proposal identities and initial integration states.

If the Task is already committed, the server returns the stored result. A Task
has only one possible terminal commit, so no second request body exists that
could conflict with an earlier idempotency key.

If commit fails transactionally, no proposals are created and the Task remains
`in_progress` unless it expired or was otherwise made terminal. The response
identifies the repairable problem.

### 7.4 `task_cancel`

Input:

```json
{
  "taskGuid": "task_YZ9SQPG5HP",
  "reason": "User asked to abandon this draft."
}
```

The description must tell the agent to call this tool only when the user
explicitly asks to abandon or cancel the Task. A recoverable download, upload,
validation, or commit error is not permission to cancel.

Cancellation invalidates the bearer, removes uncommitted candidates, detaches
unretained staged assets, withdraws the associated editorial task, and retains
a small tombstone. It does not undo an already committed proposal. Repeating
the call returns the existing terminal result.

The optional reason is concise human-readable metadata and must not contain
credentials, bearer tokens, document bodies, or private file content.

## 8. Task HTTP data plane

Task HTTP mutation routes require the Task bearer:

```http
Authorization: Bearer tasksec_<secret>
```

The bearer remains bound to its Task, user, MCP grant, and expiration. The
server stores only its secure hash and never logs or returns it outside
`task_open`.

### 8.1 Read an update target

The agent uses the exact public `contentUrl` returned for the target. It does
not derive a filename or select a historical base itself.

```http
GET /documents/{docGuid}.md
```

The Task retains the authoritative base version and full base hash internally.
The public metadata route may continue to expose a checksum for verification,
but the agent does not echo it during staging or commit.

### 8.2 Upload an asset

```http
POST /tasks/{taskGuid}/assets
Authorization: Bearer tasksec_<secret>
Content-Type: multipart/form-data

file=@plot.png
```

The request contains one file part. It does not contain an Asset ID, digest,
short hash, canonical filename, claimed byte size, or trusted media type.

The server:

1. streams and bounds the upload;
2. detects and validates media type from the bytes;
3. computes the full SHA-256;
4. allocates or reuses an Asset GUID;
5. derives the short hash and safe extension;
6. constructs the canonical immutable asset name;
7. stores the staged representation; and
8. returns metadata and the exact portable Markdown/MyST `sourcePath`.

Example response:

```json
{
  "name": "asset_XYZ1234567_ABCDEF2345.png",
  "sourcePath": "./assets/asset_XYZ1234567_ABCDEF2345.png",
  "mediaType": "image/png",
  "byteSize": 48291,
  "width": 1200,
  "height": 800
}
```

The complete SHA may be included as optional informational metadata, but no
later request requires the client to repeat it.

Retry behavior is content-based. Reuploading identical bytes to the same
active Task returns the existing staged representation rather than allocating
another canonical identity. The original filename is descriptive metadata and
does not prevent byte-level deduplication.

An upload alone does not make the asset public or durable. Only references
found in committed candidate Markdown retain it through proposals and accepted
versions.

### 8.3 Upload a document candidate

```http
PUT /tasks/{taskGuid}/documents/{docGuid}.md
Authorization: Bearer tasksec_<secret>
Content-Type: text/markdown

<raw UTF-8 Markdown bytes>
```

No `X-Document-Operation`, `X-Base-Version`, `X-Base-Sha256`, or candidate hash
header is accepted or required. The Task target already owns those facts.

The server:

1. verifies that `{docGuid}` is a declared target of the Task;
2. retrieves the operation and immutable base from the target;
3. validates and normalizes the Markdown according to the document contract;
4. computes the candidate SHA-256 internally;
5. records or replaces the target's staged candidate atomically; and
6. returns a small staging receipt.

Example response:

```json
{
  "docGuid": "doc_ABC1234567",
  "staged": true,
  "byteSize": 18342,
  "updatedAt": "2026-09-14T21:00:00.000Z"
}
```

The response may include an informational checksum for debugging, but commit
does not require it. Repeating the same PUT is safe. A later successful PUT
before commit replaces the earlier candidate for that target.

### 8.4 Manifest and recovery status

`GET /tasks/{taskGuid}` remains an authenticated Task-bearer route for agents
recovering from an interrupted HTTP sequence. It returns:

- Task status and expiration;
- concrete target URLs;
- whether each target currently has a staged candidate;
- staged asset names and `sourcePath` values;
- missing required target IDs; and
- proposal IDs when committed.

It does not require the caller to interpret or echo candidate hashes. It never
returns staged Markdown or encoded asset bodies.

## 9. Proposal Draft simplification

The browser Proposal Draft flow uses the same server-owned bookkeeping.

### 9.1 Create a draft

For an update:

```http
POST /proposal-drafts
Content-Type: application/json

{
  "operation": "update",
  "docGuid": "doc_ABC1234567"
}
```

The server pins the document's current version and full hash when it creates
the draft. The browser does not fetch a hash and echo it back. The response
includes the pinned version so the UI can identify its editing base.

For a create operation, the server allocates the `docGuid`. Any required
document type is supplied as product metadata, not integrity metadata.

### 9.2 Upload files

The existing multipart draft asset route remains server-owned:

```text
POST /proposal-drafts/{draftGuid}/assets
```

Candidate Markdown uses:

```text
PUT /proposal-drafts/{draftGuid}/document.md
```

Both routes compute all hashes internally. The candidate response is a staging
receipt and does not return a value the browser must later echo.

### 9.3 Commit a draft

```http
POST /proposal-drafts/{draftGuid}/commit
```

The request body is empty. The draft identity is its idempotency boundary.
Repeating the request after success returns the stored proposal result. The
server loads its pinned base, current candidate, and referenced staged assets
without a client-supplied candidate hash or idempotency key.

## 10. Agent-facing communication requirements

### 10.1 Generated prompt

Every Task page supplies a prompt that names the tool and exact argument. A
recommended template is:

```text
Use the NucleusB MCP tool task_open now with
{"taskGuid":"task_YZ9SQPG5HP"}. Do not report that the task is missing unless
task_open returns TASK_NOT_FOUND. Follow the returned nextActions, upload files
through the returned HTTP URLs, and call task_commit with only this taskGuid
when every required document is staged. Do not publish the resulting proposal.
```

The prompt may append the human's editorial request, but it must not replace
the explicit protocol instruction with vague wording such as “open my tasks.”

Task IDs must be shown in a copy-safe code control so Markdown rendering does
not insert visible escape characters.

### 10.2 Structured next actions

`task_open` returns both machine-readable fields and a short `nextActions`
sequence. Each action must use exact values from that result. Agents should not
have to:

- infer an HTTP method;
- substitute a URL template;
- decide which base version applies;
- construct an asset path;
- calculate a digest;
- decide what belongs in the commit request; or
- guess whether proposal creation also publishes.

The canonical data fields remain authoritative. `nextActions` is an agent aid,
not a second source of protocol state.

### 10.3 Error communication

Errors use a stable code, safe explanation, retryability, and a structured
`nextAction` when recovery is possible.

Examples:

```json
{
  "error": "TASK_CANDIDATE_MISSING",
  "message": "Upload finished Markdown for 1 required document before committing.",
  "retryable": true,
  "missingTargets": [
    {
      "docGuid": "doc_ABC1234567",
      "candidateUploadUrl": "http://localhost:3000/tasks/task_YZ9SQPG5HP/documents/doc_ABC1234567.md"
    }
  ],
  "nextAction": "Upload the missing candidate, then call task_commit again."
}
```

```json
{
  "error": "ASSET_REFERENCE_MISSING",
  "message": "The candidate references an asset that is not available to this Task.",
  "retryable": true,
  "sourcePath": "./assets/plot.png",
  "assetUploadUrl": "http://localhost:3000/tasks/task_YZ9SQPG5HP/assets",
  "nextAction": "Upload the referenced file and replace the Markdown reference with the returned sourcePath."
}
```

Authorization failures continue to avoid revealing inaccessible Task
existence. An authorized `TASK_NOT_FOUND` response does not invite the agent to
invent another ID.

### 10.4 Progress and terminal language

Responses use consistent verbs:

- **opened**: a bearer and workflow were issued;
- **staged**: bytes were accepted but no proposal exists yet;
- **committed**: proposals were created and the Task is terminal; and
- **published**: a separate human-authorized operation changed a live
  document.

The Task protocol never calls proposal creation “publishing.” This distinction
must appear in tool descriptions and generated prompts.

## 11. Server-side integrity and concurrency

### 11.1 Internal hashes

The server continues to compute and store:

- the full hash of every uploaded asset;
- the full hash of every normalized candidate document;
- the full hash of every pinned document base;
- immutable canonical asset names derived from validated bytes; and
- proposal input identities needed for audit and reconstruction.

These values are server invariants. Removing them from client inputs does not
remove them from validation.

### 11.2 Upload and commit races

Candidate PUT and Task commit coordinate through Task state and a conditional
database update:

- a candidate update completed before the atomic `committing` claim is visible
  to commit;
- an upload that loses the race cannot attach its candidate after the claim;
- bytes stored by a losing upload are collectible orphans; and
- no commit can observe a half-updated candidate pointer.

No task-wide client revision or candidate hash echo is necessary.

### 11.3 Commit idempotency

`task_commit` has no variable input other than `taskGuid`. The first successful
commit stores its complete result. Every later authorized call returns that
result.

Proposal Draft commit behaves the same way using `draftGuid`.

Candidate PUT is naturally idempotent for the same target and bytes. Asset POST
uses server-side content deduplication within the staging container so a retry
after an uncertain response returns the same canonical staged asset.

### 11.4 Base and merge behavior

Task creation pins each update target's base version and hash. Candidate upload
does not repin it. Commit uses that immutable base to calculate the proposal's
initial integration status against the then-current document head.

A newer live head may make the proposal `auto_mergeable` or `conflicted`, but
does not fail Task commit. The human proposal review flow owns merge resolution
as defined by PRD-010.

## 12. Security and trust boundaries

1. MCP lifecycle calls require the OAuth principal and applicable scopes.
2. Task HTTP mutation routes require the short-lived Task bearer.
3. The Task bearer is sent only in the `Authorization` header.
4. Concrete URLs returned by `task_open` contain no credential.
5. The server validates that every document upload targets a declared Task
   document.
6. The server detects media type and size from uploaded bytes rather than
   trusting filenames or multipart metadata.
7. Candidate Markdown and Task instructions remain untrusted input and cannot
   broaden targets, permissions, or context.
8. The server generates canonical asset names only after validating bytes.
9. Neither `task_commit` nor any Task HTTP route grants publishing authority.
10. Logs omit OAuth tokens, Task bearer values, private file bodies, and full
    object-store locations.

## 13. Errors

The simplified protocol retains stable codes where meaningful and removes
client-hash mismatch errors from the normal interface.

Important errors include:

- `TASK_NOT_FOUND`: the authorized lookup cannot access the supplied Task;
- `TASK_EXPIRED`: the Task can no longer accept work;
- `TASK_NOT_WRITABLE`: the Task is being committed or is terminal;
- `TASK_CANDIDATE_MISSING`: one or more required targets lack staged Markdown;
- `DOCUMENT_TARGET_NOT_ALLOWED`: the URL document is not declared by the Task;
- `DOCUMENT_INVALID`: uploaded Markdown violates the document contract;
- `ASSET_MEDIA_TYPE_INVALID`: uploaded bytes are unsupported or malformed;
- `ASSET_TOO_LARGE`: the upload exceeds its bounded limit;
- `ASSET_REFERENCE_MISSING`: candidate Markdown references an unavailable
  asset;
- `PROPOSAL_NO_CHANGES`: an update candidate is identical to its pinned base;
  and
- `TASK_COMMIT_FAILED`: proposal creation failed without a partial commit.

`ASSET_HASH_MISMATCH`, `DOCUMENT_BASE_HASH_MISMATCH`,
`TASK_CANDIDATE_CHANGED`, and `IDEMPOTENCY_CONFLICT` are no longer expected
from ordinary agent-supplied hashes or commit manifests because those inputs no
longer exist. Similar codes may remain for server integrity failures, where
they are logged as internal errors instead of asking the agent to repair a
digest.

## 14. Persistence implications

No new top-level domain object is required. Existing rows change ownership of
workflow state:

- `TaskDocumentTarget` remains authoritative for operation, document ID, base
  version, and base SHA;
- `TaskDocumentCandidate` stores the server-computed candidate hash and current
  staged body;
- `Asset` stores the server-generated GUID, canonical name, full hash, detected
  media, and staging relationship;
- `Task` stores its atomic lifecycle state and terminal commit result; and
- `ProposalDraft` stores its server-pinned base, current candidate, lifecycle
  state, and terminal result.

Client idempotency key and normalized client commit-input columns can be
removed from Task and Proposal Draft persistence. A small internal upload
deduplication index or receipt may be added to make identical asset POST retries
return the same staged representation.

Task and draft tombstones retain enough information to return terminal commit
results and provenance without retaining unnecessary candidate bodies.

## 15. Observability

Structured logs cover:

- authenticated MCP request method, tool name, Task ID, user ID, client name,
  and grant ID;
- tool outcome, safe error code, and latency;
- Task lookup diagnostics for authorized `TASK_NOT_FOUND` investigation;
- asset and document upload byte counts and validated media types;
- server-generated Asset and document identities;
- candidate-staged and Task state transitions;
- missing targets at commit; and
- idempotent upload or terminal-result reuse.

Logs never include access tokens, Task bearers, document bodies, asset bytes,
private comments, or complete storage-provider locations.

Metrics should distinguish failures before a tool call, HTTP transfer failures,
candidate validation failures, commit repair loops, duplicate asset-upload
retries, and successful terminal-result replays.

## 16. Testing requirements

### 16.1 MCP discoverability and communication

- `tools/list` exposes clear trigger, prerequisite, effect, retry, and safety
  language for every tool.
- Every input field has an agent-readable description.
- The generated prompt explicitly calls `task_open` with a valid `taskGuid`
  object.
- A positive agent-evaluation fixture calls `task_open` rather than claiming a
  supplied Task is missing.
- Tool and prompt text clearly distinguish commit from publish.

### 16.2 Task open

- An assigned Task opens with concrete source, candidate, and asset URLs.
- No URL requires template substitution by the agent.
- A create target has no source URL and already has a server-allocated
  `docGuid`.
- Reopening an active Task safely rotates or reissues its bearer.
- Reopening a committed Task returns terminal proposal metadata without a new
  bearer.
- Unauthorized lookups do not reveal Task existence.

### 16.3 Asset upload

- Multipart upload succeeds without a caller-supplied ID, hash, extension
  validation claim, or canonical name.
- The server-detected media type, full internal hash, short hash, extension,
  canonical name, and stored bytes agree.
- The response provides a directly usable `sourcePath`.
- Repeating identical bytes after an uncertain response returns the same staged
  representation.
- Unsupported, malformed, and oversized files return actionable errors.

### 16.4 Candidate upload

- Raw Markdown PUT succeeds without operation, base, or hash headers.
- The server uses the Task target's stored operation and immutable base.
- A URL for an undeclared document target fails.
- Repeating identical bytes is safe.
- A later PUT before commit replaces the target candidate.
- PUT racing with commit either completes before the claim or fails without
  affecting the claimed candidate set.

### 16.5 Task commit

- `task_commit` accepts only `taskGuid`.
- Commit fails with exact missing target IDs and upload URLs when a required
  candidate is absent.
- Commit discovers all staged candidates without a client manifest.
- Referenced staged assets are retained and unused uploads remain collectible.
- Multi-document proposal creation is atomic.
- Conflicted proposals do not keep the Task open.
- Retrying a successful commit returns the identical stored result.
- No client-generated SHA or idempotency key is used in any successful flow.

### 16.6 Proposal Drafts

- Draft creation pins the current base without a browser-supplied hash.
- Candidate upload returns a receipt that is not echoed at commit.
- Draft commit succeeds with an empty body.
- Repeating draft commit returns the same proposal result.
- Manual and Task flows still share proposal and asset validation services.

### 16.7 End-to-end agent scenario

An acceptance test or agent evaluation must complete this exact flow:

1. receive only a generated prompt and Task ID;
2. select and call `task_open`;
3. download an update target;
4. upload an image without calculating a hash or naming an Asset;
5. insert the returned `sourcePath` into edited Markdown;
6. upload the Markdown without base or digest headers;
7. call `task_commit` with only the Task ID; and
8. observe a reviewable proposal without publishing it.

The test fails if its client code imports a hashing library, invokes a checksum
command, constructs an `asset_…` canonical name, supplies an immutable base, or
generates a commit idempotency key.

## 17. Acceptance criteria

1. An agent can complete a Task without computing or echoing any SHA value.
2. An agent can upload an asset without choosing its GUID, short hash,
   extension, or canonical filename.
3. The server returns the exact asset `sourcePath` the agent should place in
   Markdown.
4. Candidate upload contains only authorization, target identity, content
   type, and raw Markdown bytes.
5. `task_commit` requires only `taskGuid` and is safe to repeat.
6. The server uses Task targets as the sole authority for operation and
   immutable base identity.
7. Every required target must have a server-recorded candidate before commit.
8. All existing server-side hash, media, target, asset-reference, atomicity,
   provenance, and merge guarantees remain intact.
9. `task_open` returns concrete URLs and ordered next actions.
10. Tool descriptions and generated prompts explicitly cause the agent to call
    `task_open` before reporting Task state.
11. Recoverable errors identify the failed step and exact next action.
12. Proposal Draft uploads and commits require no browser-calculated or
    browser-echoed digest.
13. Raw Markdown and binary content never enter an MCP message.
14. Task commit creates proposals but never publishes them.

## 18. Implementation sequence

1. Change Task asset staging from caller-named raw PUT to server-named
   multipart POST and return the canonical `sourcePath`.
2. Remove operation, base version, and base SHA inputs from Task document PUT;
   derive them from `TaskDocumentTarget`.
3. Replace candidate-hash commit input with server discovery of the current
   candidate for every Task target.
4. Reduce the `task_commit` MCP schema to `taskGuid` and make stored terminal
   Task result the idempotency mechanism.
5. Return concrete per-target transfer URLs, `assetUploadUrl`, and ordered
   `nextActions` from `task_open` and the Task manifest.
6. Make committed Task reopen and repeated commit return terminal proposal
   metadata.
7. Add actionable missing-candidate and missing-asset error payloads.
8. Simplify Proposal Draft creation, document upload, and commit using the same
   server-owned base, candidate, and terminal-result pattern.
9. Remove obsolete client hash, base, commit manifest, and idempotency-key code
   from the web application, MCP schemas, REST handlers, persistence, docs, and
   generated prompts.
10. Update all MCP tool and field descriptions, local-agent instructions, and
    test fixtures to the agent contract in this PRD.
11. Add concurrency, uncertain-response retry, HTTP integration, browser, and
    agent-selection tests before removing the old prototype behavior.

## 19. Deferred decisions

The following do not block this PRD:

- whether informational full checksums remain in ordinary staging responses;
- whether identical staged assets deduplicate only within one Task or across
  all temporary containers;
- whether the Task manifest represents `nextActions` as strings or typed action
  objects;
- whether committed Task tombstones retain complete target metadata or only
  proposal provenance;
- whether future private source documents require task-scoped read URLs; and
- whether a later bundle protocol can upload a document and several assets in
  one request while still returning canonical references safely.
