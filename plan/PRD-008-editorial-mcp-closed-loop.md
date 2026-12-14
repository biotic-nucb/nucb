# PRD-008: Editorial MCP closed-loop prototype

Status: proposed\
Prepared: 2026-09-02

## 1. Summary

NucleusB will prove that a person can receive an editorial task, authorize an
external AI agent to work under limited delegated permissions, and receive a
reviewable change proposal from that agent without the agent publishing the
document directly.

The prototype replaces real email delivery with a **Fake email** workflow on
the main documents page. A user selects a document and style guide, writes an
editorial task, and creates a simulated email containing a temporary task link.
Following that link opens an editorial-task landing page that explains how to
connect or launch an MCP-capable agent.

The agent authenticates to NucleusB through an OAuth-style browser consent flow.
After authorization, it uses the NucleusB MCP server to:

1. list the authenticated user's editorial tasks;
2. read the selected document;
3. read the applicable style guide;
4. read comments on the document; and
5. submit a document change proposal linked to the task.

The proposal enters the existing change-proposal review flow. The document
owner can review and publish it using the collision-aware behavior from
PRD-007. The agent cannot modify the live document.

This PRD establishes one closed loop. It does not attempt to implement general
agent orchestration, automatic task generation, real notifications, or
unattended publishing.

## 2. Product principle

NucleusB centralizes documents, guides, tasks, permissions, and review history.
Users bring the AI client and model that perform editorial inference.

The temporary task link and the agent authorization serve different purposes:

- the temporary link lets a human open one simulated email task;
- the OAuth grant lets an MCP client act with a limited subset of that human's
  NucleusB permissions; and
- the resulting proposal records both the human principal and the client that
  submitted it.

The temporary link is never an MCP bearer credential. An agent does not receive
the user's password, browser cookie, fake-email token, or prototype identity
header.

## 3. Current-system alignment

The present implementation already provides most of the final third of the
loop:

- The React document list is the correct location for **Fake email**.
- The API is a Fastify modular monolith with shared TypeBox contracts and
  Prisma persistence.
- The prototype has `demo-author`, `demo-reviewer`, and `editor-agent` identities selected in
  the browser and sent as `x-nucb-user`.
- Documents have canonical current MyST source and immutable numbered
  revisions.
- Comments belong to documents and can be listed independently from the
  document body.
- `DocumentChangeProposal` stores a patch against an immutable base revision
  and does not change the live document.
- The existing proposal endpoint reconstructs the base revision, normalizes
  content, calculates a trusted server-side patch, and creates an open
  proposal.
- PRD-007 and the current UI provide proposal review, collision handling, and
  publication as a normal document revision.

This work must reuse the existing proposal application service rather than
creating an MCP-specific proposal format or a second proposal table.

The current `x-nucb-user` mechanism is useful for the prototype website but
is not suitable for an external MCP client. Identity extraction is currently
duplicated in document, comment, and proposal routes. This work should
introduce a shared authenticated-principal boundary used by both HTTP routes
and MCP tools.

No style-guide or editorial-task model currently exists. Both are introduced
by this PRD.

## 4. Goals

1. Demonstrate the complete fake-email-to-reviewed-proposal loop locally and
   in the deployed prototype.
2. Let a human manually create an editorial task associated with one document,
   one style guide, and one recipient.
3. Display a realistic simulated email with a temporary task link without
   sending email.
4. Give the task landing page enough instructions for a person to connect an
   MCP-capable agent.
5. Authenticate an external MCP client through a browser-based delegated
   authorization flow.
6. Enforce the scopes `docs:read`, `guides:read`, `comments:read`,
   `proposals:create`, and `tasks:read` on the server.
7. Let an authenticated agent discover the exact task text entered in the fake
   email workflow.
8. Let the agent obtain the referenced document, guide, and comments without
   receiving unrelated private application data.
9. Let the agent submit a proposal through the same validation and persistence
   behavior used by the web application.
10. Associate the proposal with the originating task and record delegated-agent
    provenance.
11. Keep publication under the existing human review workflow.

## 5. Non-goals

- Sending real email, integrating an email provider, or handling delivery,
  bounce, unsubscribe, or notification preferences.
- Password authentication, account recovery, multifactor authentication, or a
  production identity provider.
- Automatic task creation after document, guide, comment, or link changes.
- Scheduled maintenance or a central AI worker.
- Background execution when the user's agent is offline.
- Choosing, paying for, hosting, or rate-limiting the user's model provider.
- Allowing MCP clients to create or edit documents, guides, comments, users, or
  tasks.
- Allowing MCP clients to approve, publish, reject, or withdraw proposals.
- Refresh tokens or indefinitely connected clients in the first closed-loop
  prototype.
- General assignment, due dates, reminders, escalation, task claiming, task
  discussion, or task deletion.
- Multiple documents or multiple guides in one task.
- Style-guide version migration, compliance scanning, link checking, or code
  execution.
- A universal deep link capable of launching every MCP host application.
- The MCP protocol's asynchronous Tasks extension. NucleusB editorial tasks are
  domain records returned by the `tasks_read` tool; they are not MCP protocol
  execution tasks.

## 6. Terminology

- **Editorial task:** A persistent instruction asking one user to propose an
  editorial change to one document using one guide.
- **Fake email:** An in-application simulation that creates and displays an
  editorial task and its temporary human-facing link.
- **Temporary task link:** A random, expiring, single-purpose URL used to open a
  task landing page. It does not authorize MCP calls.
- **Human principal:** The NucleusB user who grants access to an MCP client.
- **MCP client:** Software hosting an AI model and connecting to NucleusB's MCP
  endpoint.
- **Client grant:** A revocable authorization issued to an MCP client for a
  human principal and an explicit set of scopes.
- **Agent-authored proposal:** A normal `DocumentChangeProposal` submitted with
  a client grant rather than directly from the browser UI.
- **Style guide:** Versioned MyST editorial guidance referenced by a task.

## 7. End-to-end user experience

### 7.1 Create a fake email and task

The main `/documents` page adds a secondary **Fake email** button beside
**New document**. Selecting it opens `/fake-email`.

The page contains a form with:

- **Recipient:** one of the prototype users, defaulting to the active user;
- **Document:** required document selector;
- **Style guide:** required guide selector;
- **Subject:** prefilled from the document and editable, maximum 200
  characters; and
- **Task for the editor:** required plain text, maximum 10,000 characters.

Selecting **Create fake email** atomically creates an editorial task and a
temporary task-link grant. It then changes the page from composition mode to a
simulated received-email view. It does not send any network email.

The fake email displays:

- From: `NucleusB editorial assistant`;
- To: the recipient display name;
- subject;
- the exact task text;
- document title;
- guide title and version;
- expiry time; and
- the complete clickable temporary URL, visible as text so the prototype can
  demonstrate what a real email would contain.

The view also offers **Create another fake email** and **Back to documents**.

### 7.2 Follow the temporary link

The temporary URL has the form:

`https://<nucb-host>/editorial-tasks/open/<opaque-token>`

The raw token is random and contains no user, document, or task data. NucleusB
stores only its cryptographic hash. The token expires after 24 hours and is
invalidated when a replacement link is generated.

Following a valid link opens a human-facing task landing page. Because the
current prototype has no real website login, the page uses the active
prototype-user selector as the simulated signed-in identity.

If the active user is not the task recipient, the page says that the link was
issued to another user and does not reveal the task, document, or guide. The
user may switch to the correct prototype identity and retry.

A valid recipient sees:

- the task text and subject;
- links to the document and guide;
- task status;
- the NucleusB MCP server URL;
- a copyable suggested prompt, for example: “Open my NucleusB editorial tasks,
  complete task `<public task id>`, and submit a change proposal. Do not
  publish the document.”;
- **Connect an agent** instructions; and
- **Fix manually**, linking to the normal document editor.

The page must explain that the agent will open a browser authorization page the
first time it connects and that the proposed change will still require review.

The MVP may provide vendor-specific setup instructions for one tested MCP host
plus generic copyable endpoint instructions. It must not imply that browsers
can universally launch an arbitrary installed agent.

### 7.3 First-time agent connection

The user adds the displayed remote MCP endpoint to an MCP-capable host. The
endpoint is:

`https://<nucb-api-host>/mcp`

The client initially calls the MCP server without a valid token. NucleusB returns
the standard authorization challenge and protected-resource metadata. The MCP
host discovers the authorization server and opens the user's browser.

For this prototype, the authorization screen uses the active prototype user as
the simulated signed-in identity. It shows:

- the requesting client name and client identifier;
- the NucleusB server being accessed;
- the five requested scopes in plain language;
- the access-token lifetime; and
- **Authorize** and **Deny**.

After approval, the authorization server returns a short-lived authorization
code to the client's registered redirect URI. The client exchanges it using
PKCE for an opaque access token bound to the NucleusB MCP resource. The MCP host,
not the model, stores the token.

The first version issues access tokens for 24 hours and does not issue a
refresh token. On expiry, the client repeats the browser authorization flow.
This keeps the prototype revocable and avoids implementing durable offline
access before it is needed.

### 7.4 Repeat agent use

If the MCP host already has an unexpired grant, no new browser page is needed.
The user can ask the agent to list their NucleusB editorial tasks. If the grant
has expired or been revoked, the host receives an authorization challenge and
restarts authorization.

Authentication is a host/protocol concern. Tool output and task instructions
must never tell the language model to ask for a password, copy a bearer token,
or invent an authorization URL.

### 7.5 Agent completes the task

For the demonstrated happy path, the agent:

1. calls `tasks_read` and finds the open task containing the exact manually
   entered text;
2. calls `editorial_workspace_open` and downloads the task context to local
   files through its task-bound HTTP capability;
3. inspects the document, pinned guide, and comments locally;
4. drafts revised MyST in `document.md` and generates any figures as local
   files;
5. uploads figures through the workspace's raw multipart asset endpoint and
   inserts their returned portable paths; and
6. uploads the finished `document.md` and summary through the workspace's
   multipart proposal endpoint.

The server calculates and persists the trusted patch. The tool result returns
the proposal ID, task status, proposal-review URL, and change counts. It does
not return a publish capability.

### 7.6 Human closes the loop

The task landing page and document page show that a proposal was submitted.
The user opens the existing proposal review page, reviews every hunk, handles
any collisions, and publishes or finishes without changes under PRD-007.

Task state follows proposal state:

- proposal created: `proposal_submitted`;
- proposal published: `completed`;
- proposal finished without changes: `completed`;
- proposal withdrawn: task returns to `open`;
- proposal remains open: task remains `proposal_submitted`.

The closed-loop demonstration is complete when the proposal is visible in the
existing **Proposed changes** panel. Publishing is included in the user journey
but does not require new MCP behavior.

## 8. MCP interface

### 8.1 Protocol and transport

Implement the server as a module inside the existing Fastify deployment using
the stable TypeScript MCP SDK and remote HTTP transport supported by the chosen
interoperability target. `/mcp` is separate from `/api/v1` but calls the same
application services.

The implementation should target the current stable MCP specification at the
time development begins. The 2026-07-28 specification changed the protocol
core and authorization guidance, so the exact SDK version and tested client
versions must be recorded in the implementation PR rather than silently
floating.

MCP resource authorization follows the specification's protected-resource
metadata, authorization-server discovery, PKCE, resource indicator, bearer
token, and audience-validation requirements. See:

- https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization
- https://blog.modelcontextprotocol.io/posts/2026-07-28/

### 8.2 Scopes versus tool names

The requested colon-delimited names are OAuth scopes. MCP tool names use
portable underscore names:

| OAuth scope        | MCP tool           | Purpose                                                 |
| ------------------ | ------------------ | ------------------------------------------------------- |
| `tasks:read`       | `tasks_read`       | List or retrieve the principal's editorial tasks        |
| `docs:read`        | `docs_read`        | Read the document referenced by an accessible task      |
| `guides:read`      | `guides_read`      | Read the guide version referenced by an accessible task |
| `comments:read`    | `comments_read`    | Read comments for an accessible task document           |
| `proposals:create` | `proposals_create` | Create a proposal for an accessible open task           |

Each tool verifies both its required OAuth scope and row-level access. Possession
of `docs:read` alone does not permit reading arbitrary records if the principal
could not access them.

For this closed-loop prototype, document/guide/comment reads through MCP must
be task-bound: the caller supplies an accessible task ID, and the server derives
the associated document or guide. This minimizes accidental disclosure and
makes the demonstrated agent behavior deterministic. General search and
browsing tools may be added later.

### 8.3 `tasks_read`

Required scope: `tasks:read`

Input:

```ts
{
  taskId?: string;
  status?: "open" | "proposal_submitted" | "completed";
  limit?: number; // default 20, maximum 100
}
```

Output per task:

```ts
{
  id: string;
  subject: string;
  instructions: string;
  status: "open" | "proposal_submitted" | "completed";
  document: {
    id: string;
    title: string;
    currentRevision: number;
  }
  guide: {
    id: string;
    title: string;
    version: number;
  }
  proposalId: string | null;
  createdAt: string;
  updatedAt: string;
}
```

Only tasks assigned to the human principal are returned. The response must
preserve the task text exactly, except for JSON encoding.

### 8.4 `docs_read`

Required scope: `docs:read`

Input:

```ts
{
  taskId: string;
}
```

Output:

```ts
{
  id: string;
  title: string;
  slug: string;
  contentMyst: string;
  currentRevision: number;
  contentSha256: string;
  updatedAt: string;
}
```

The returned revision and hash give the agent an explicit proposal base. The
tool rejects a missing, inaccessible, completed, or deleted task/document with
a non-disclosing error.

### 8.5 `guides_read`

Required scope: `guides:read`

Input:

```ts
{
  taskId: string;
}
```

Output:

```ts
{
  id: string;
  title: string;
  version: number;
  contentMyst: string;
  contentSha256: string;
}
```

The task pins a specific guide version. Editing a guide after task creation
must not silently change the instructions for that task.

### 8.6 `comments_read`

Required scope: `comments:read`

Input:

```ts
{
  taskId: string;
  disposition?: "open" | "resolved" | "ignored"; // default open
}
```

Output includes comment ID, body, author display name, disposition, anchor
health, safe excerpt, current anchor, and timestamps. It reuses the current
comment presentation contract and does not expose internal anchor candidates or
scores.

### 8.7 `editorial_workspace_open` and proposal upload

Required scope: `proposals:create`

The MCP input contains only:

```ts
{
  taskId: string;
}
```

The tool returns a thirty-minute task-, user-, and grant-bound capability with
URLs to download context, upload raw assets, and submit a local `document.md`.
Codex and Claude Code use ordinary authenticated `curl` requests. Full document
text and binary data never enter MCP tool arguments. The compatibility
`proposals_create` tool always fails with `DOCUMENT_UPLOAD_REQUIRED` and points
the agent to this workspace flow.

Server behavior:

1. Verify that the task is assigned to the principal and is `open` when opening
   and on every workspace request.
2. Verify the task's document and pinned guide still exist.
3. Verify `baseRevision` exists for the task document.
4. Reuse the normal proposal service to normalize MyST, reject no-op or
   oversized proposals, calculate the patch and hashes, and create an open
   `DocumentChangeProposal`.
5. Set the proposal's `createdBy` to the human principal, not the prototype
   `editor-agent` user.
6. Record the OAuth client grant as submission provenance.
7. Link the task and proposal and atomically set the task to
   `proposal_submitted`.
8. Reject a second proposal for the same task with `TASK_ALREADY_PROPOSED`.

Output:

```ts
{
  taskId: string;
  taskStatus: "proposal_submitted";
  proposalId: string;
  proposalStatus: "open";
  linesAdded: number;
  linesDeleted: number;
  hunkCount: number;
  reviewUrl: string;
}
```

Tool descriptions are untrusted-agent boundaries. They must require local-file
download/edit/upload for Codex and Claude Code, forbid full-document or binary
MCP arguments, require loud failure rather than inline fallback, and state that
workspace submission creates a reviewable proposal but does not publish.

## 9. Authentication and authorization

### 9.1 Prototype website identity

The website continues to use the prototype identity selector and
`x-nucb-user` for existing routes. This remains visibly labeled as prototype
behavior.

The OAuth authorization page may use that selected identity to simulate an
already signed-in user, but the MCP endpoint must never accept
`x-nucb-user`. MCP requests require a bearer token.

### 9.2 Authorization-code flow

The minimum authorization service provides:

- protected-resource metadata for `/mcp`;
- authorization-server metadata;
- authorization endpoint;
- token endpoint;
- client identification compatible with the selected test MCP hosts;
- authorization code with PKCE; and
- token revocation or an equivalent grant-revocation endpoint/UI.

Authorization codes are single-use, expire within five minutes, and store only
the hash of the code. Access tokens are opaque random values, stored hashed,
expire after 24 hours, and are never written to application logs.

Every access token is bound to:

- human principal user ID;
- MCP client ID;
- exact granted scopes;
- the canonical NucleusB MCP resource/audience;
- issue and expiry times; and
- a revocable grant ID.

The authorization server must validate exact redirect URIs and PKCE. The MCP
server must validate token expiry, revocation, scopes, and audience on every
request. It must not pass the incoming token to another service.

The implementation may initially request all five scopes as one bundle because
all are required for the demonstrated workflow. The consent screen still lists
each one separately. Later work may add incremental authorization.

### 9.3 Client interoperability spike

Before building the full UI, complete a bounded spike against at least one
desktop/CLI MCP host intended for the demonstration. Confirm:

- the host supports remote HTTP MCP;
- it follows protected-resource and authorization-server discovery;
- it can identify/register itself using the stable MCP authorization mechanism;
- it supports the chosen redirect URI and PKCE flow;
- it displays or opens the browser authorization page; and
- it retains the access token for subsequent calls.

Prefer the current Client ID Metadata Documents mechanism. If the first tested
host still requires deprecated Dynamic Client Registration, compatibility may
be added behind a narrowly scoped endpoint, but it must be called out in the
implementation PR and must not weaken redirect-URI validation.

The implementation is not accepted based solely on direct HTTP calls or a
custom script. At least one real MCP host must complete the loop.

### 9.4 Revocation UI

The prototype user settings surface—or, if no settings surface exists, the task
landing page—shows connected MCP clients for the active prototype user with:

- client name;
- scopes;
- authorization time;
- expiry time; and
- **Revoke**.

Revocation immediately causes subsequent MCP calls using that grant to fail.

## 10. Data model

Names are illustrative Prisma names and should follow the repository's mapping
conventions.

### 10.1 `EditorialGuide`

```text
id                  UUID primary key
title               string, 1..200
currentVersion      integer >= 1
createdBy           User FK
createdAt           timestamp
updatedAt           timestamp
deletedAt           nullable timestamp
```

### 10.2 `EditorialGuideVersion`

```text
id                  UUID primary key
guideId             EditorialGuide FK
versionNumber       integer >= 1
contentMyst         string, max 2,000,000
contentSha256       string
createdBy           User FK
createdAt           timestamp
unique              (guideId, versionNumber)
```

The first prototype may seed one guide and omit guide-authoring UI. It must
still use version rows so task behavior is pinned and later guide editing does
not require a migration.

### 10.3 `EditorialTask`

```text
id                  UUID primary key
publicId            random, non-sequential public identifier, unique
subject             string, 1..200
instructions        string, 1..10,000
status              open | proposal_submitted | completed
documentId          Document FK
guideId             EditorialGuide FK
guideVersion        integer
assignedTo          User FK
createdBy           User FK
proposalId          nullable unique DocumentChangeProposal FK
createdAt           timestamp
updatedAt           timestamp
rowVersion          integer, default 1
```

Deleting a document or guide must not cascade-delete audit history silently.
The MVP may prevent deletion while an open task references the record.

### 10.4 `EditorialTaskLink`

```text
id                  UUID primary key
taskId              EditorialTask FK
tokenHash           unique cryptographic hash
expiresAt           timestamp
invalidatedAt       nullable timestamp
createdAt           timestamp
```

Task-link creation returns the raw token once for display. List and read APIs
never return it again.

### 10.5 OAuth records

Persist minimal, auditable records for MCP clients, authorization codes, client
grants, and access tokens. Secrets, authorization codes, and access tokens are
stored only as hashes. Expired records may be pruned, while proposal provenance
retains a stable client/grant identifier and human-readable client name.

### 10.6 Existing proposal additions

Add nullable provenance fields or relations to `DocumentChangeProposal`:

```text
editorialTaskId     nullable unique EditorialTask relation
submittedVia        web | mcp, default web
mcpClientGrantId    nullable client-grant relation
```

Existing proposals remain `web` submissions. An MCP proposal uses the grant's
human principal as `createdBy`. The UI presents it as, for example,
“Demo Author via Example Agent,” without creating a synthetic user per client.

## 11. Application-service boundaries

Do not call Fastify route handlers from MCP tools. Extract/reuse application
services with typed inputs and an authenticated principal:

```ts
type Principal = {
  userId: string;
  displayName: string;
  channel: "web" | "mcp";
  scopes: Set<string>;
  clientGrantId?: string;
  clientName?: string;
};
```

At minimum, shared services should cover:

- reading one task with row-level authorization;
- reading a task's document, pinned guide, and comments;
- creating a trusted change proposal; and
- advancing task state when proposal state changes.

HTTP and MCP adapters validate transport-specific schemas, construct a
principal, call the application service, and serialize the response. Database
modules remain transport-agnostic.

## 12. HTTP/UI surface

Illustrative endpoints:

- `POST /api/v1/fake-emails` — create task plus temporary link;
- `GET /api/v1/editorial-tasks/open/:token` — validate link and return task
  landing data for the active prototype user;
- `GET /api/v1/editorial-guides` — populate fake-email guide selector;
- `GET /api/v1/editorial-guides/:id/versions/:version` — human guide page;
- `GET /api/v1/editorial-tasks/:id` — browser task status;
- `GET /.well-known/oauth-protected-resource/mcp` — MCP resource metadata;
- authorization-server metadata endpoint at the standards-defined location;
- `GET/POST /oauth/authorize` — prototype consent flow;
- `POST /oauth/token` — code exchange;
- `POST /oauth/revoke` — revoke token/grant where supported;
- `POST /mcp` — MCP protocol endpoint.

Exact well-known paths and metadata must follow the stable MCP/OAuth
specification implemented by the pinned SDK. They should not be invented from
the illustrative list above.

Browser task status may be refreshed by polling after an agent is launched.
Real-time sockets and push notifications are unnecessary for this prototype.

## 13. Validation and error behavior

All MCP errors must be useful to the host without disclosing inaccessible
resource existence. Important application codes include:

- `AUTHORIZATION_REQUIRED`;
- `INSUFFICIENT_SCOPE`;
- `TASK_NOT_FOUND`;
- `TASK_NOT_OPEN`;
- `TASK_ALREADY_PROPOSED`;
- `DOCUMENT_NOT_FOUND`;
- `GUIDE_NOT_FOUND`;
- `REVISION_NOT_FOUND`;
- existing `NO_CHANGES`;
- existing `PROPOSAL_TOO_LARGE`; and
- existing patch/integrity errors.

The system treats task and guide content as untrusted text. It must not allow
instructions embedded in one task or document to broaden scopes, select another
user, access another task, expose tokens, or bypass proposal review.

## 14. Security and privacy requirements

1. MCP access is denied by default and requires a valid bearer token.
2. `x-nucb-user` is rejected or ignored on `/mcp` and OAuth token endpoints.
3. Temporary task tokens and OAuth credentials are generated with a
   cryptographically secure random source and stored hashed.
4. Temporary links never appear in normal task-list APIs, analytics payloads,
   referrer URLs, or server logs.
5. Authorization codes are single-use and protected by PKCE.
6. Access tokens are audience-bound to the exact MCP resource and checked on
   every request.
7. Scope checks are followed by row-level authorization checks.
8. An MCP client cannot create a proposal for a document other than the one on
   the supplied accessible task.
9. The server creates proposal patches; it never trusts a client-supplied patch
   or hash.
10. Agent output cannot publish live content.
11. Tool inputs, authorization failures, and token values are redacted from
    logs where needed.
12. Production-like deployment uses HTTPS. Plain HTTP is permitted only for
    loopback local development where the tested MCP host supports it.
13. CORS configuration for the website is not used as an authorization
    mechanism for MCP.
14. The consent page escapes all client-controlled names, URIs, and metadata.

## 15. Observability

Record structured events without document bodies, guide bodies, task text,
authorization codes, or bearer tokens:

- fake email/task created;
- temporary task link opened, expired, invalidated, or recipient-mismatched;
- authorization approved, denied, expired, or revoked;
- MCP tool invoked, with tool name, user ID, client grant ID, task ID, outcome,
  latency, and error code;
- proposal created from task; and
- task state changed.

Retain the existing request ID behavior and propagate a correlation ID through
the MCP adapter and shared application service where supported.

## 16. Testing strategy

### 16.1 Unit tests

- Task/link creation, hashing, expiry, invalidation, and recipient checks.
- Guide-version pinning.
- Scope and row-level authorization for every MCP tool.
- PKCE verification, redirect matching, code one-time use, token expiry,
  audience checks, and revocation.
- Task state transitions and one-proposal-per-task invariant.
- Proposal provenance presentation.
- Exact preservation of manually entered task instructions.

### 16.2 API integration tests

- Create fake email → open temporary link as recipient.
- Reject the same link for a different user without leaking task details.
- Complete the authorization-code flow and call each MCP tool with the issued
  access token.
- Verify wrong scopes and wrong audience fail.
- Verify `x-nucb-user` alone cannot call MCP.
- Submit an MCP proposal and verify the existing proposal reconstruction,
  hashes, patch, author, task link, and review response.
- Withdraw/apply/finish the proposal and verify task state behavior.

### 16.3 Web tests

- **Fake email** appears on the document list.
- The form creates a task and displays the simulated email and full temporary
  link.
- The task link displays setup instructions and correct task data.
- Expired, malformed, and wrong-recipient links have clear states.
- Proposal submission appears on both the task page and document page without a
  full-page reload after polling.

### 16.4 Real-host acceptance test

Using at least one documented MCP host:

1. Create a fake email task in the browser.
2. Follow its temporary link.
3. Add/connect the NucleusB MCP server.
4. Observe the MCP host open the NucleusB authorization page.
5. Authorize as the task recipient.
6. Ask the agent to complete the task.
7. Observe calls to all five tools with the intended scopes.
8. Verify the agent sees the exact task text, correct guide version, current
   document revision, and comments.
9. Verify an open proposal appears in the existing review UI with human and
   MCP-client provenance.
10. Review and publish or finish without changes in the browser.

Capture the host name/version, MCP SDK version, protocol version, setup steps,
and any compatibility concessions in a short development document.

## 17. Acceptance criteria

1. The main document page has a **Fake email** button.
2. A prototype user can manually create one editorial task tied to one
   recipient, document, and pinned guide version.
3. NucleusB displays a realistic fake email containing the exact task text and a
   working, expiring temporary link without sending email.
4. The link is not an MCP credential and does not reveal the task to another
   prototype user.
5. The landing page explains how to connect the tested MCP host and provides a
   copyable MCP URL and task prompt.
6. A previously unauthorized MCP client triggers a browser consent flow; the
   model never receives a password or bearer token.
7. NucleusB issues a revocable, 24-hour, audience-bound access token after
   approval.
8. The MCP server enforces the five specified scopes and task-level row access.
9. `tasks_read` returns the exact manual task text only to the assigned user.
10. The agent can read the referenced current document, pinned guide version,
    and document comments.
11. `proposals_create` creates a normal open `DocumentChangeProposal`, links it
    to the task, and advances the task to `proposal_submitted` atomically.
12. The proposal is attributed to the human user with MCP-client provenance,
    and no synthetic agent user is used as the author.
13. The agent cannot modify or publish the live document through MCP.
14. The proposal appears in the current document review UI and can complete the
    existing PRD-007 workflow.
15. At least one real MCP host completes the entire flow.

## 18. Implementation sequence

1. Run the real-host interoperability spike and pin the SDK/protocol/client
   targets.
2. Extract the shared principal and proposal-creation application-service
   boundaries from the existing route modules.
3. Add guide, guide-version, editorial-task, task-link, and proposal-provenance
   persistence plus seed data.
4. Add shared contracts and REST endpoints for fake-email composition, link
   landing data, guides, and task status.
5. Build the **Fake email**, simulated email, and task landing pages.
6. Add MCP protected-resource metadata and the minimal prototype OAuth
   authorization service.
7. Implement the five scoped MCP tools using task-bound application services.
8. Connect proposal and task lifecycle state.
9. Add revocation UI, redacted observability, integration tests, browser tests,
   and the real-host acceptance test.

## 19. Deferred decisions

- Production account/password or external identity-provider architecture.
- Refresh tokens and unattended/offline agent access.
- Whether users may grant access to all readable documents rather than only
  task-bound documents.
- General document search and link-graph tools.
- Machine-readable guide rules in addition to MyST prose.
- Automatic task generation, scheduling, claiming, reminders, and real email.
- Community workers, budgets, quotas, bounties, and rate limits.
- Trusted automation scopes for comments, task updates, or publishing.
- Multi-document tasks and tasks referencing external source bundles.
