# Development

Run `./dev.sh` from the repository root. It creates `.env` when needed, installs dependencies, starts Postgres, applies migrations, installs built-in guides on an empty database, starts the API and web app, waits for the UI, and opens Firefox at `http://localhost:5183`. Create an account through sign-up. Existing databases keep their accounts, passwords, and guides. API documentation is at `http://localhost:3000/docs`.

The UI is available at `http://localhost:5183`; the API is available at `http://localhost:3000`. Port `5183` is strict: if it is already occupied, Vite exits with an error instead of selecting a different port. Press `Ctrl-C` in the development terminal to stop the API and web app. The Postgres container remains running.

The editorial MCP prototype is documented in [editorial-mcp.md](editorial-mcp.md).

## Development user switching

Set `DEV_SWITCH_USERS` in `.env` to a comma-separated list of account display
names to show the **Dev user** dropdown when running `pnpm dev` or `./dev.sh`. It works from the sign-in page too. Switching
creates a normal HttpOnly cookie session, revokes the replaced session, clears
cached account data, and resets page state while keeping the current URL. Unsaved
editor changes require confirmation. The switcher resolves each username against
active accounts in the local database, without seed IDs or merge records. Missing
or ambiguous accounts are disabled; exactly one active account with an email and
password is required for each name. Retired accounts are excluded. Production
database copies use their existing accounts without changing passwords.

The API dev command explicitly sets `NODE_ENV=development` and
`DEV_USER_SWITCHING=true`. Both are required, and any
`NUCB_DEPLOYMENT_ENVIRONMENT` disables the feature. The routes are never registered
in production, staging, test, or an unset environment, even with the flag enabled.
Requests must also arrive over a loopback socket and browser requests must use a
local origin; existing account-origin checks still apply. The production Docker
image sets `NODE_ENV=production`. Vite removes the switcher from production web
bundles. The API accepts only the names configured in `DEV_SWITCH_USERS`, never an
arbitrary user ID or a browser-supplied identity header.

## Login-free draft workspace

`pnpm dev` also starts an isolated workspace at `http://localhost:5184`.
`WORKSPACE_ORIGIN` defaults to that URL; keep it distinct from the account UI
and API origins. Both Vite ports are strict. The workspace Vite server proxies
only `/api/v1/workspace/*` and the public viewer catalog/guides to the API,
preserving the incoming Host header for origin checks.

Open an authenticated draft review page and choose **Create editing link**, or
use the `workspaceUrl` returned by `draft_open` / `draft_submit_change`. The
fragment carries a reusable editing secret; the bootstrap exchanges it for an
eight-hour HttpOnly session and removes the fragment before loading content.
A non-secret `grant` selector remains in the URL so independent links to the
same draft can coexist in different tabs without replacing each other.
Do not paste a real link into logs, issue trackers, stored Markdown, or test
fixtures. The account-only `reviewUrl` (also returned as legacy `previewUrl`)
contains no editing secret.

Links have no expiry timer. Acceptance, discard, configured draft expiry,
reassignment, disabled accounts, explicit link revocation, and revocation of
an issuing MCP delegation end applicable access. Browser session or ordinary
OAuth-token expiry does not expire an editing link. Reopen its original URL
to renew a browser session without login. Grant controls are on authenticated
review pages; the workspace cannot issue links or publish/propose changes.

Apply the workspace migration with `pnpm db:migrate`. Existing drafts receive
no editing grants until an authorized editor or agent requests one. Expired
browser sessions are removed by the existing auth cleanup job.

Run focused database and actual browser tests against the local development
services with:

```sh
pnpm --filter @nucb/api exec dotenv -e ../../.env -- env RUN_INTEGRATION=1 vitest run test/workspace.integration.test.ts
WORKSPACE_LIVE=1 pnpm --filter @nucb/web exec playwright test --config playwright.workspace.config.ts
```

The browser config starts `pnpm dev` if needed. It tests a clean IAB context,
source edits, managed FASTA upload and SeqViz rendering, comments, concurrent
edits, an independently authenticated review browser, and revocation with an
unsaved recovery buffer. It creates and cleans up its own database fixtures.
The ordinary browser configuration excludes this database-backed case and
the production viewer suite. Run their dedicated configurations; the live
workspace test additionally requires `WORKSPACE_LIVE=1`.

## Preview production data locally

After `pnpm install`, stop the local dev server and run:

```sh
source ./env-deploy.sh
./scripts/pull-prod-db.sh --replace-local
pnpm dev
```

The script takes a fresh verified production backup while production stays
online, downloads and checks the archive, saves the current local database,
replaces the local Compose database, applies pending Prisma migrations from this
checkout, regenerates the Prisma client, and copies the production images and
uploads into the local filesystem asset store. It requires AWS CLI credentials,
`jq`, and the SSH key configured in `infra/aws/environments/production.tfvars`.
It uses `AWS_PROFILE` and `NUCB_AWS_ACCOUNT_ID` from the deployment configuration.
Use `--profile NAME` to select different credentials for the same AWS account.
Expired SSO sessions trigger `aws sso login`. The script verifies the account
before contacting production and reads the backup bucket from the host's configuration.
It also checks that the effective
`DATABASE_URL` targets the standard local Compose database and that Docker uses
a local Unix socket. Run it from any directory.

Private backup files remain in `_local/backups/prod-pull-*/`: the production dump
and verified manifest, the backup log, and `local-before-pull.dump` for the
previous local data. If restore or migration fails, keep the dev server stopped
and use the saved dump to recover local data if needed. Remove old backup
directories when you no longer need them.

Start the preview with `pnpm dev` or `./dev.sh`. Sign in with your production
credentials or use the dev user switcher; the import script does
not reset passwords or seed users. Both original assets and image previews are
downloaded from S3, checked against the local database's hashes and sizes, and
written with the metadata sidecars required by the filesystem adapter. Existing
verified files are skipped and unrelated local files are kept. Production S3
is only read; leave `ASSET_S3_BUCKET` unset in your local shell and `.env`.
The destination uses the same `ASSET_STORE_ROOT` and working directory as the
API (relative paths resolve under `apps/api/`). Assets that were deleted from
production S3 cannot be copied; this is a development preview, not a recovery
of historical S3 versions.

If you already imported the database and only need the missing images, run:

```sh
./scripts/pull-prod-db.sh --assets-only
```

This reads production's storage configuration and copies assets referenced by
the existing local database. It leaves the database and migrations untouched
and does not take another production backup. Refresh the browser afterward.

Managed document assets use the gitignored `_local/assets/` filesystem store by default. Set `ASSET_STORE_ROOT` to move that development store; AWS deployments set `ASSET_S3_BUCKET` and use the private S3 adapter instead.

Asset cleanup runs at API startup and hourly. Uploads belonging to active drafts
are retained until those drafts are published, discarded, or explicitly expire;
expired agent bearer credentials do not release them. Revision, proposal, and
private saved-edit references also retain assets. Unretained uploads older than
24 hours are eligible for deletion, including unused uploads from closed drafts.

Email verification is temporarily bypassed to simplify testing; the complete
flow remains in place behind `EMAIL_VERIFICATION_REQUIRED`. Password-reset
messages (and verification messages when re-enabled) are written to the API log
in local development. Configure the `SMTP_*` and `EMAIL_FROM` values in `.env`
to send them through an SMTP provider. Production intentionally refuses to
treat an unsent message as successful when SMTP is not configured.

To reset local data, run `pnpm db:reset`. It deletes NucleusB's local Postgres
volume, recreates the database, applies migrations, and installs the built-in
guides. To initialize a new database after applying migrations manually, run
`pnpm db:init --if-empty`. The initializer creates only a non-login system
identity and the built-in guides. Run the quality gate with the commands in the
root README.

## Application notices

Use the shared `.notice` styles for application state messages: `.info` for
informational state (pale blue), `.warning` for attention or pending work (amber),
`.success` for completed actions (green), and `.error` for failures (red). Keep
the state explicit in the text as well as the color. These styles supply padding
and consistent heading, body, and action spacing; use `.form-actions` for buttons.
Static notices can be labeled sections or asides. Use `role="status"` for changing
status messages and `role="alert"` for errors that need immediate attention.
Document-authored MyST admonitions retain their separate renderer theme.

## Shared working drafts

Manual editing, agent uploads, and the login-free workspace now use the same
`DraftDocumentCandidate` and `DraftDocumentRevision` history. Visiting a document
with personal unfinished work resumes `/documents/:id/edit`. The account editor
opens the starting published text before the agent's first upload and updates
from saved agent revisions without overwriting unsaved typing. **Combine changes**
uses the original draft revision, the latest saved revision, and the user's local
source. Conflicts remain editable until resolved.

**Save draft** and Ctrl/Cmd+S persist source without publishing. **Publish** saves
any current typing and publishes that exact workspace revision, using the existing
publication merge checks. No agent submission or approval stage is required for
an owner. Nonowners can propose changes. Multi-document drafts retain their group;
the editor shows all targets and publication applies to the group. Every target
must have a valid candidate before publication. Draft-link credentials still
cannot publish, propose, or access account APIs, even if an account cookie exists.

**View published version** opens `/documents/:id?view=published` and remains on
published content across refreshes. It offers **Resume editing your draft**.
Normal visits fail visibly if the working-draft lookup fails, with retry and an
explicit published-view link. Agent activity reflects a recent draft open,
manifest read, or upload, expires after two minutes, and clears on submission.
Last-editor information continues to identify saved agent changes afterward.

`DocumentWorkingDraft` remembers the current user's choice for each document.
The `/documents/:id/working-draft` GET lists only that person's active work; POST
resumes or creates the shared working copy. Agent creation and AI setup reuse it.
Multiple older copies require an explicit choice and are never silently combined
or discarded. Group creation refuses to fork overlapping unfinished work.

Older `DocumentSavedEdit` rows are converted transactionally when selected:
source, original published base, history, comment snapshot, and private attachment
retention move into the shared draft before the old row is consumed. Other copies
remain intact. Old clients cannot recreate a separate saved copy once shared work
exists. The legacy saved-edit APIs remain available for unconverted copies.
Apply `20261029000000_unified_working_drafts` with `pnpm db:migrate` and regenerate
the Prisma client when updating an existing checkout.

Run `working-drafts.spec.ts`, `saved-edits.spec.ts`, and the existing workspace
browser suite for authoring. Database coverage is in
`test/working-drafts.integration.test.ts`, `test/workspace.integration.test.ts`,
and the existing saved-edit/protocol suites. Load `.env` before invoking the API
integration tests, for example:

```sh
pnpm exec dotenv -e .env -- pnpm --filter @nucb/api exec env RUN_INTEGRATION=1 vitest run test/working-drafts.integration.test.ts test/workspace.integration.test.ts
```

## MyST rendering checks

The shared `MystPreview` renders document pages, editor previews, and editorial
previews. Its styles live in `apps/web/src/styles/myst.css`. Keep the full
`katex/dist/katex.css` import as well as the MyST theme import: the theme supplies
only math layout adjustments. KaTeX's stylesheet supplies its fonts, fraction
layout, and the rule that visually hides accessible MathML. Without it, equations
and inline variables appear twice. Preserve that MathML for screen readers.

Author inline math with `$N$` and display math with `$$` blocks or the `{math}`
directive. Do not add a duplicate plain-text equation or hide MathML in the source
to compensate for a stylesheet problem.

PostCSS scopes the theme and generated Tailwind utilities to `.myst-content` and
`.hover-card-content`. The latter contains reference popovers portalled outside
the preview. Tailwind preflight stays disabled to preserve application styles;
the scoped resets in `myst.css` supply the borders, table layout, and media rules
the renderer needs. Keep scanning `myst-to-react`'s installed JavaScript when
changing Tailwind configuration. Footnotes also need the current AST in
`ArticleProvider`; the preview renders their definitions at the end of the article
so references work by click as well as hover.

Run the focused browser regression suite with:

```sh
pnpm --filter @nucb/web test:e2e myst-rendering.spec.ts
```

The reusable sample is `apps/web/e2e/fixtures/myst-rendering.md`. Paste it into a
local document to inspect the real document page and editor preview. The suite
checks inline and display math, accessible MathML, loaded math fonts, callouts and
dropdowns, table alignment, lists and tasks, definition lists, strikethrough,
quotes, code highlighting and line numbers, figures and captions, Mermaid,
footnotes and styled reference popovers, and narrow viewport overflow. API data
and the example figure are mocked so it does not require a seeded database or
external image server.

The shared `packages/myst` library owns `biotic-myst-v1`, source interpretation,
asset destination ranges, titles, reference targets and structured diagnostics.
The directive/role/option inventory is `packages/myst/src/profile.ts`; changes
require fixtures. API publication boundaries run the same analysis, including
KaTeX. Draft/review saves remain editable; errors block submission and publication,
while warnings do not. Browser previews show safe source fallbacks for unsupported
constructs. The KaTeX override in `pnpm-workspace.yaml` aligns the transform engine
with the web stylesheet and fonts; verify it with `pnpm why -r katex`.

Supported features include ordinary Markdown, tables, task/definition lists,
callouts/dropdowns, code, images/figures, local references, math/chemistry,
footnotes, local glossaries, simple inline roles, and strict Mermaid diagrams.
Use explicit text for ordinary HTTPS/DOI links and canonical Biotic document URLs.
Frontmatter/project configuration, custom macros/substitutions, citations,
relative document links, includes/embeds, tabs/grids/proofs, raw HTML elements,
external metadata previews and execution are deferred and produce errors.
HTML comments and fenced source examples remain inert. Use the JavaScript MyST
guide at https://mystmd.org/guide for syntax; Sphinx is a separate implementation.

CI also runs the specimen against a production build with a deployment base path
and the production CSP (no frames or external metadata fetches):

```sh
pnpm --filter @nucb/web exec playwright test --config playwright.myst.config.ts
```

Markdown export preserves source and hashes and writes managed bytes at the paths
used by each current document and historical revision, including legacy paths.

## Historical revisions and Revert

History links each published revision to a read-only rendered document at
`/documents/:id/revisions/:revision`. The URL stays pinned after later edits.
Historical views show the original title, source, retained files, and pinned
viewer settings using the current application renderer, without current comment
overlays or editing controls. History supports loading older revisions beyond
the initial 100 and retains comparison selections in the URL.

Owners can choose **Revert** from History or a historical view. The review page
shows the changes from current to selected content and accepts an optional
reason. Confirmation appends a new revision; it keeps all earlier revisions,
current ownership/type, drafts, proposals, saved edits, and comment closure state.
Current comment anchors are reconciled as with an ordinary publication. The
manual editor's recovery entry point uses the same flow and protects unsaved
work with save-for-later, discard, and cancel choices.

`POST /api/v1/documents/:id/restore` retains its API path but now enforces an exact
`baseRevision` match. A stale review returns `DOCUMENT_ADVANCED` and requires
another confirmation; reverting never uses the editor's three-way merge path.
The server reconstructs the target and atomically records the new revision,
asset references, comment reconciliation, `revertedToRevision`, optional
`revertReason`, and automatic change summary. Existing historical revisions are
not rewritten to infer revert provenance. Apply the revision-revert database
migration before running the updated API.

## Shared document ownership

Any owner can publish, restore, change the document type, review proposals,
close comments, upload assets, and manage ownership from the **Owners** panel.
Enter a username, email address, or group name to grant access. For an email
without an account, confirm the invitation to save the owner grant and send an
account setup link. The owner appears as **Pending** until they register through
the link. Registration activates the existing grant.
The **See everyone** link shows a sorted, deduplicated list of people with owner
access, including direct and nested group members. Group membership changes
apply to existing grants. Owners can remove a user or group grant as long as at
least one active owner retains access. Owners keep separate private drafts and
saved edits.

Direct additions and removals of people from documents or groups queue an email
in the same transaction as the access change. The API delivers queued email in
the background. Adding or removing a group grants or revokes inherited access
without sending each member an email. A new account invitation sends one setup
email that identifies the document or group.

`document_owners` and `document_group_owners` store grants and who added them.
`documents.created_by` retains creator attribution. An insert-only trigger gives
each new document its initial owner. The direct-access migration converts
eligible pending document invitations to grants and records when they were
converted, while preserving invitation history. Conversion does not queue email.

Run `ownership.spec.ts` for the ownership UI and
`test/ownership.integration.test.ts` with `RUN_INTEGRATION=1` for direct grants,
permission parity, authorization, and notifications.

## Email delivery preferences

All outgoing email uses the same delivery check and includes an **Unsubscribe**
link in both formats. The link opens a public confirmation page. A confirmation
stops mail for that address, including account invitations, verification,
password resets, notifications, and the production email check if the operator
address unsubscribes. Signed-in users can change delivery from **Settings →
Manage emails**. Preferences are keyed by the hash of the normalized address so
they also apply to recipients who do not have an account.

The production email check needs the email preferences database migration.
