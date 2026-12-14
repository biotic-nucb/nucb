# NucleusB full-stack prototype implementation plan

Status: ready for implementation\
Prepared: 2026-08-14

## 1. Goal

Build a small but complete vertical slice of NucleusB as a maintainable modular monolith. A new maintainer should be able to clone the repository, start the supporting services with Docker Compose, run the application locally, edit and version MyST documents, attach files, record structured facts, export the knowledge in open formats, and run the full test suite.

This is an architecture prototype, not a production launch. It should prove the boundaries and developer workflow while keeping the implementation small enough to understand in one sitting.

## 2. Prototype acceptance criteria

The prototype is complete when all of the following are true:

1. A clean machine with Node 24 LTS, pnpm, Git, and Docker can follow the README and reach a working application.
2. `docker compose up -d` starts PostgreSQL and S3-compatible object storage with health checks and persistent named volumes.
3. `pnpm dev` starts the React application and Fastify API with useful startup errors when infrastructure is unavailable.
4. A user can create, list, open, edit, save, and delete a document whose source is ordinary MyST Markdown.
5. Every successful document save creates an immutable version, and two stale editors cannot silently overwrite one another.
6. The MyST editor is accessed only through a NucleusB-owned React adapter. No other application code imports or reaches into its internals.
7. A user can view document history and restore an earlier version by creating a new current version.
8. A user can upload, download, list, and delete an attachment through an object-storage abstraction.
9. A user can create and list a small structured fact attached to a document.
10. OpenAPI documentation is generated from the API's runtime validation schemas.
11. A data export produces human-readable MyST files plus JSONL metadata/facts and ordinary attachment files without requiring the web application to interpret them.
12. Unit, API integration, and browser smoke tests pass from documented commands.
13. Formatting, linting, type checking, tests, and production builds pass in CI and locally.

## 3. Scope boundaries

### Included

- Document CRUD and immutable document version history.
- MyST source editing and live preview through the Antmicro MyST Editor.
- Structured facts sufficient to prove a second domain module and relational links.
- S3-compatible attachment storage.
- A recovery-oriented open-format export.
- A development identity seam with one seeded user.
- API validation, consistent errors, OpenAPI, logging, migrations, seed data, and health checks.
- A minimal usable UI, responsive enough for laptop and tablet widths.
- Automated tests and maintainership documentation.

### Explicitly deferred

- Production authentication and authorization. The prototype must leave an OIDC-ready identity boundary, but it will use a clearly labelled development user.
- Real-time multi-user collaboration and the editor's collaboration server.
- Comments, suggestions, notifications, moderation, federation, AI features, semantic search, and vector storage.
- Background job infrastructure.
- Kubernetes or independent microservices.
- Public production deployment.
- A polished design system.

Deferring these features is a scope decision, not permission to embed assumptions that would prevent them later.

## 4. Architectural decisions

### Runtime and repository

- Node.js 24 LTS, pinned in `.nvmrc`, `.node-version`, and `package.json#engines`.
- pnpm workspaces with a committed lockfile and pinned package-manager version.
- TypeScript in strict mode throughout; ESM only.
- One repository and one deployable application, organized as a modular monolith.
- Dependency versions are pinned by the lockfile. Automated broad dependency upgrades are not part of the prototype.

Node 24 is the current LTS line as of this plan. The locally installed Node 23 is end-of-life, so implementation and CI must not rely on it.

### Web application

- React + TypeScript + Vite.
- React Router for URL-addressable screens.
- TanStack Query for server-state fetching, mutation, invalidation, and error handling.
- Native forms and small local components; no large UI framework for this prototype.
- CSS modules or plain colocated CSS with a small token file. Accessibility is part of acceptance, not a later styling pass.
- A thin fetch client consuming shared contract types. Components do not construct API URLs ad hoc.

### API

- Fastify 5 on Node 24.
- TypeBox JSON Schemas as the single source for request, response, and error validation.
- `@fastify/swagger` and `@fastify/swagger-ui` for OpenAPI output and local API documentation.
- Pino structured logging through Fastify. Request IDs must be returned to clients and included in errors/logs.
- One stable `/api/v1` namespace.
- RFC 9457-style problem details for non-success responses, with a small documented application error-code vocabulary.

### Persistence

- PostgreSQL as the sole relational database.
- Prisma for schema, generated client, and migrations. Domain repositories hide Prisma types from handlers and frontend contracts.
- UUID primary keys generated by PostgreSQL or the persistence layer; timestamps stored as timezone-aware values in UTC.
- Database constraints enforce uniqueness and relationships. Application validation complements rather than replaces constraints.
- Transactions cover document creation/versioning, restoration, and attachment metadata changes.

### Object storage

- An `ObjectStore` application interface with S3 and in-memory test implementations.
- S3-compatible storage in local Docker Compose. Use a versioned image reference, private-by-default bucket, startup bucket initialization, and named volume.
- The database stores attachment metadata and object keys, never public provider URLs.
- Downloads pass through an authorized API endpoint in the prototype. Presigned URLs can be added later without changing the domain interface.

### MyST content and editor

- The canonical editable representation is a UTF-8 MyST Markdown string.
- Stored versions never contain editor state, React state, rendered HTML, or a serialized editor AST.
- Parsing/validation uses MyST's JavaScript packages behind a `MystParser` application interface.
- The Antmicro editor is an imperative Preact component. It must be mounted and disposed by one React adapter with this application-facing shape:

```ts
type MystDocumentEditorProps = {
  value: string;
  title: string;
  readOnly?: boolean;
  onChange(value: string): void;
  onSave(value: string): Promise<void>;
};
```

- The adapter owns DOM mounting, change extraction, cleanup, editor-specific styling, and any `window.myst_editor` access.
- Editor acquisition must be reproducible. During the integration spike, prefer a published immutable release if one exists and is usable. Otherwise pin an exact upstream commit and check in the minimum distributable artifact, license, provenance, checksum, and update instructions under `vendor/myst-editor/`. Never depend on a mutable `main` branch at build time.
- The first editor task is a time-boxed integration spike. If reliable change notification cannot be established through the public API, implement the same adapter with a plain textarea plus MyST preview and record the editor issue. Do not leak a workaround into document screens.

### Open-format survival

The application database is operational storage, but it must not be the only intelligible representation of the knowledge. The repository will include a supported export command that writes:

```text
export/
  manifest.json
  documents/
    <slug>.md
  document-versions/
    <slug>/<version>.md
  facts.jsonl
  attachments.jsonl
  assets/
    <attachment-id>/<original-filename>
```

The manifest records schema version, export timestamp, application version, and checksums. Export ordering is deterministic where practical. An automated test must prove that seeded documents, facts, and attachment bytes appear in the export.

## 5. Repository layout

```text
nucb/
  apps/
    api/
      src/
        app.ts
        server.ts
        infrastructure/
        modules/
          attachments/
          documents/
          facts/
          identity/
          system/
        shared/
      test/
    web/
      src/
        app/
        components/
        features/
          attachments/
          documents/
          facts/
        lib/
        styles/
      e2e/
  packages/
    contracts/
    database/
    test-support/
  vendor/
    myst-editor/                 # only if the spike requires vendoring
  scripts/
  plan/
  docs/
    architecture/
    development.md
    recovery.md
  compose.yaml
  package.json
  pnpm-workspace.yaml
  tsconfig.base.json
```

Module folders own their domain types, use cases, repositories, HTTP routes, and tests. Modules may depend on shared infrastructure interfaces, but one domain module must not import another module's database implementation.

## 6. Initial data model

### `users`

- `id`
- `display_name`
- `external_subject` nullable and unique, reserved for later OIDC mapping
- `created_at`, `updated_at`

### `documents`

- `id`
- `slug` unique
- `title`
- `current_version_number`
- `created_by`, `created_at`, `updated_at`
- `deleted_at` nullable for recoverable deletion in the prototype

### `document_versions`

- `id`
- `document_id`
- `version_number`, unique with `document_id`
- `content_myst`
- `content_sha256`
- `change_summary` nullable
- `created_by`, `created_at`

Versions are append-only. A save receives `expectedVersion`; a transaction locks/checks the document, inserts the next version, and advances `current_version_number`. A mismatch returns HTTP 409 with the current version number.

### `facts`

- `id`
- `document_id` nullable
- `subject`
- `predicate`
- `object_value`
- `unit` nullable
- `source_note` nullable
- `created_by`, `created_at`, `updated_at`

This intentionally modest shape proves structured data, provenance, and exports without pretending to settle the long-term scientific ontology.

### `attachments`

- `id`
- `document_id` nullable
- `object_key` unique
- `original_filename`
- `media_type`
- `byte_size`
- `sha256`
- `created_by`, `created_at`

An upload streams to object storage while computing size/checksum, then records metadata. Failed metadata writes trigger best-effort object cleanup and a logged error. Delete removes metadata and object with retry-safe behavior.

## 7. HTTP surface

```text
GET    /health/live
GET    /health/ready
GET    /api/v1/openapi.json

GET    /api/v1/documents
POST   /api/v1/documents
GET    /api/v1/documents/:id
PATCH  /api/v1/documents/:id
DELETE /api/v1/documents/:id
GET    /api/v1/documents/:id/versions
GET    /api/v1/documents/:id/versions/:version
POST   /api/v1/documents/:id/versions
POST   /api/v1/documents/:id/restore

GET    /api/v1/documents/:id/facts
POST   /api/v1/documents/:id/facts
PATCH  /api/v1/facts/:id
DELETE /api/v1/facts/:id

GET    /api/v1/documents/:id/attachments
POST   /api/v1/documents/:id/attachments
GET    /api/v1/attachments/:id/content
DELETE /api/v1/attachments/:id
```

Collection endpoints use stable cursor pagination, even if the first UI only shows one page. Responses never expose Prisma models directly.

## 8. User-visible vertical slice

The prototype has four principal routes:

1. `/documents` — searchable document list, create action, empty/loading/error states.
2. `/documents/new` — title, slug, starter MyST content, validation.
3. `/documents/:id` — rendered/read view, facts, attachments, version summary, and edit action.
4. `/documents/:id/edit` — MyST editor adapter, explicit save, dirty-state warning, conflict handling, and version history/restore.

The seeded sample should be a small biological protocol demonstrating headings, a directive, a citation/link, one fact, and one attachment. Seed data must be clearly fictional or public-domain and safe to commit.

## 9. Delivery phases

### Phase 0 — foundation and guardrails

- Create workspace/root configuration, Node pins, scripts, TypeScript configs, linting, formatting, `.env.example`, and ignore rules.
- Establish the directory layout and package boundaries.
- Add a concise architecture decision record for the modular monolith and open-format rule.
- Create CI that installs with a frozen lockfile and initially runs formatting, linting, type checks, and builds.

Exit: all empty/skeleton packages build under Node 24 and CI commands are documented.

### Phase 1 — infrastructure and editor risk spike

These tracks can run in parallel after Phase 0.

Infrastructure track:

- Add Compose services, health checks, environment validation, Prisma schema/migration, database client lifecycle, object-store interface, local S3 implementation, and seed command.
- Prove PostgreSQL and object storage with integration tests.

Editor track:

- Determine the reproducible source/acquisition method for Antmicro MyST Editor.
- Build the React adapter in an isolated route or Storybook-free harness.
- Prove initial content, edit/change capture, remount with another document, cleanup, save, and production Vite build.
- Record the upstream commit/release, license, update procedure, and any limitations.

Exit: infrastructure is healthy, migrations/seeds run, and the editor boundary is proven or has exercised the documented fallback.

### Phase 2 — document vertical slice

- Implement shared schemas and problem details.
- Implement document repositories/use cases/routes with versioning and optimistic concurrency.
- Build document list, create, read, edit, history, and restore screens.
- Add API integration tests and browser tests for create/edit/version/restore/conflict behavior.

Exit: a document can complete its whole lifecycle through the browser and all saves are recoverable versions.

### Phase 3 — facts and attachments

- Implement fact CRUD within the intentionally small prototype schema.
- Implement streaming attachment upload/download/delete and UI.
- Validate file names, configured size limits, content type handling, checksums, and object-key isolation.
- Add integration and browser coverage for both modules.

Exit: a document can carry structured facts and ordinary downloadable files without coupling either module to the editor.

### Phase 4 — export, hardening, and handoff

- Implement deterministic, versioned open-format export with checksums.
- Add the seeded-data export test.
- Finish readiness checks, shutdown behavior, error screens, accessibility smoke checks, and production builds.
- Write root README quick start, development guide, architecture overview, recovery/export guide, and editor update guide.
- Run the entire quality gate from a clean checkout and rebuild containers without relying on uncommitted state.

Exit: every prototype acceptance criterion is demonstrated and documented.

## 10. Agent work packages

Use one integration owner throughout. Agents should receive a package below, its prerequisite commit, exact owned paths, and the acceptance checks. They should not make opportunistic edits outside those paths.

### Package A — workspace foundation

Owns root configuration, CI, empty package scaffolds, and architecture docs. Must land first. No domain features.

Acceptance: clean install, lint, type-check, test placeholder, and build scripts all succeed under Node 24.

### Package B — persistence and local infrastructure

Prerequisite: A. Owns `compose.yaml`, `packages/database`, database/object-store infrastructure, migrations, seed data, and infrastructure tests. Coordinates shared environment keys with the integration owner.

Acceptance: Compose becomes healthy; migrate, seed, reset, and infrastructure tests are repeatable.

### Package C — MyST integration spike

Prerequisite: A. Owns the editor adapter, isolated harness/tests, and `vendor/myst-editor` only if needed. Does not build document screens or alter API contracts.

Acceptance: the adapter contract works in development, tests, and a production Vite build; provenance and fallback outcome are documented.

### Package D — document API and contracts

Prerequisites: A and the database schema portion of B. Owns `packages/contracts` document schemas and `apps/api` document module.

Acceptance: API integration tests cover CRUD, immutable versions, restore, validation, 404, and stale-write 409.

### Package E — document web experience

Prerequisites: C and D. Owns document feature screens, route wiring, and document browser tests. Consumes rather than changes established contracts and adapter APIs.

Acceptance: create/read/edit/history/restore works through the browser, including dirty state and conflict UX.

### Package F — facts and attachments

Prerequisites: B and D's shared error/contract conventions. Owns fact/attachment contracts, API modules, web features, and their focused tests. If two agents split this package, facts and attachments must have disjoint file ownership.

Acceptance: fact CRUD and attachment upload/download/delete work through the browser and enforce constraints.

### Package G — export and final quality gate

Prerequisites: B, D, and F. Owns export code, recovery tests/docs, cross-cutting end-to-end tests, and final README integration. It may fix integration defects but should route architectural changes back to the integration owner.

Acceptance: export contains checksummed open data; all documented commands pass from a clean checkout.

Recommended execution waves:

```text
Wave 1: A
Wave 2: B + C
Wave 3: D
Wave 4: E + F
Wave 5: G + integration review
```

## 11. Test strategy and quality gate

### Unit tests

- Vitest for domain use cases, schema utilities, conflict handling, editor adapter lifecycle helpers, export naming/checksums, and object-store contract tests.

### API integration tests

- Fastify `inject()` against a dedicated PostgreSQL test database.
- Real S3-compatible storage for a small focused attachment suite; in-memory object store for broader API cases.
- Migrations run before the suite. Each test is isolated through truncation or transactions with an explicit, reliable strategy.

### Browser tests

- Playwright on Chromium for the critical document lifecycle and attachment/fact smoke paths.
- Tests use stable accessible roles/labels rather than CSS implementation selectors.
- Capture trace/screenshot only on failure in CI.

### Required pre-merge command

```text
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:e2e
pnpm build
```

Root scripts orchestrate packages; maintainers should not need to remember workspace-specific commands for the normal quality gate.

## 12. Operational and security baseline

- Validate all environment variables at startup and fail with actionable messages.
- No secrets in the repository. Compose defaults are development-only and labelled as such.
- Bind infrastructure ports to localhost in development.
- Use non-root application containers and multi-stage builds when the app container is added.
- Limit upload size, sanitize displayed filenames, generate storage keys server-side, and never serve uploaded bytes as executable application assets.
- Set security headers and a restrictive CORS policy appropriate to the local web origin.
- Do not render unsanitized user HTML. Treat MyST preview output as untrusted until its sanitization behavior is verified and covered by a test.
- Log identifiers and outcomes, not document bodies, credentials, or attachment contents.
- Readiness checks verify database and object-store dependencies; liveness checks only process health.
- Handle SIGTERM/SIGINT by stopping new requests and closing server/database connections.

## 13. Documentation deliverables

- Root `README.md`: purpose, prerequisites, five-minute quick start, common commands, and project map.
- `docs/development.md`: environment, Compose, migrations, seeds, tests, troubleshooting, and clean reset.
- `docs/architecture/0001-modular-monolith.md`: boundaries and dependency rules.
- `docs/architecture/0002-open-content-formats.md`: MyST source and export guarantees.
- `docs/architecture/0003-myst-editor-adapter.md`: acquisition, adapter contract, upstream version, known limitations, update/removal procedure.
- `docs/recovery.md`: export structure, verification, and how to recover content without running the UI.
- Generated OpenAPI JSON plus interactive local documentation.

## 14. Decisions intentionally left reversible

- Production OIDC provider.
- Hosting platform, managed PostgreSQL vendor, and S3 provider.
- Long-term fact/ontology model.
- Search implementation beyond simple PostgreSQL queries.
- Whether collaboration is worth operating.
- Whether the Antmicro editor remains the best editor after the prototype.

The interfaces around identity, storage, parsing, and editing exist specifically so these decisions can change without rewriting the rest of the application.

## 15. Integration-owner checklist

Before accepting each package:

- Review scope and unexpected cross-module imports.
- Confirm no generated secrets, local volumes, exports, or editor build scratch files are committed.
- Run the package's focused checks and the root type check.
- Require migrations for schema changes and reject edits to already-applied migrations.
- Keep public contract changes deliberate and synchronized with OpenAPI.
- Update the plan when a material assumption changes; do not let implementation silently become the architecture record.

Before declaring the prototype finished:

- Start from a clean checkout using only documented prerequisites.
- Build and start infrastructure, migrate, seed, and run the application.
- Exercise the acceptance flow manually once.
- Run the complete quality gate.
- Produce an export and inspect its MyST, JSONL, attachment bytes, manifest, and checksums.
- Stop and restart everything to verify persistence and clean shutdown.

## 16. Primary upstream references

- Node release policy and status: <https://nodejs.org/en/about/previous-releases>
- Fastify TypeScript documentation: <https://fastify.dev/docs/latest/Reference/TypeScript/>
- Antmicro MyST Editor: <https://github.com/antmicro/myst-editor>
- MyST developer guide: <https://mystmd.org/guide/developer>
