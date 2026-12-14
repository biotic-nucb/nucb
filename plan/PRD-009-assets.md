# PRD-009: Immutable assets for MyST documents

Status: proposed\
Prepared: 2026-09-10

## 1. Summary

NucleusB will support images, static plots, and text-native diagrams in MyST
documents without embedding binary data in the canonical Markdown. MyST remains
the human-readable source of truth. It refers to managed assets through normal,
portable relative paths; PostgreSQL stores asset metadata and relationships;
and an `AssetStore` abstraction stores the immutable bytes.

The first release supports user-uploaded PNG, JPEG, WebP, and sanitized SVG
assets, including static plots produced by tools such as Matplotlib or R. It
adds drag/drop, paste, file selection, live preview, proposal review, revision
retention, cache-aware delivery, and checksummed export. A later step in this
PRD adds Mermaid diagrams whose source remains directly in MyST and therefore
does not require an asset upload.

The existing editorial MCP loop is extended so an authorized agent can:

1. discover the assets referenced by its task document;
2. read a bounded visual representation of one referenced asset;
3. stage a new immutable asset for the task; and
4. refer to that staged asset in a normal document change proposal.

An agent cannot alter an existing asset, attach an asset to an unrelated
document, or publish an asset or document. Proposed assets become visible to a
human in the existing proposal-review flow before any reference reaches the
live document.

Interactive visualizations, arbitrary notebook outputs, and server-side code
execution are deliberately deferred.

## 2. Product and architecture decisions

This PRD makes the following decisions:

1. **MyST stays text.** Binary image data is not stored as base64 or data URIs
   in `content_myst`.
2. **The source uses ordinary MyST.** Images use Markdown image syntax or the
   MyST `{image}` and `{figure}` directives. NucleusB does not invent a new
   image directive.
3. **References are portable paths.** Managed assets appear in source as
   `./assets/<asset-id>/<safe-filename>`. Provider URLs, S3 keys, presigned
   query strings, and browser blob URLs never appear in canonical MyST.
4. **Bytes and metadata are separated.** PostgreSQL stores metadata,
   provenance, state, and references. An `AssetStore` stores original and
   derived bytes.
5. **Every asset is immutable.** Replacing an image creates a new asset ID and
   changes the MyST path. Bytes behind an existing asset ID are never
   overwritten.
6. **Old documents remain reproducible.** Any asset referenced by a retained
   document revision or proposal is retained with it.
7. **HTTP caching is based on immutable identity.** Content hashes and ETags
   permit long-lived caching without stale-image invalidations.
8. **The application owns asset resolution.** A NucleusB parser/renderer
   adapter resolves portable source paths to the correct authenticated media
   response. Document screens do not know object-store details.
9. **Agent assets use the proposal boundary.** MCP-created assets are staged
   for one accessible task and cannot become live except through the existing
   human-reviewed proposal workflow.
10. **Interactive content is a separate feature.** This work provides safe,
    static representations that can become fallbacks for future interactive
    plots.

## 3. Current-system alignment

The current application already has the right document and review concepts but
does not have an asset subsystem:

- `contentMyst` is the canonical current document body.
- numbered document revisions reconstruct immutable historical MyST;
- `DocumentChangeProposal` contains a trusted server-calculated patch and is
  published only through human review;
- `MystPreview` parses MyST in the browser and renders the AST using
  `myst-to-react`;
- the current renderer passes image-node URLs through to the browser without a
  NucleusB asset-resolution or build phase;
- the export command writes current and reconstructed historical Markdown but
  no asset bytes;
- attachment UI, API, schema, and local object storage were intentionally
  removed by PRD-002; and
- the MCP tools currently return JSON as text, and `docs_read` returns MyST but
  no asset manifest or image content.

The earlier PRD-001 object-store design remains directionally useful, but this
work reintroduces a narrower first-class **document asset** feature rather than
the old generic attachment feature.

This work must preserve the current MyST editor adapter boundary, revision
integrity checks, collision-aware proposal review, task-bound MCP authorization,
and human-only publication rule.

## 4. Goals

1. Let a user upload, paste, or drop a supported image into either the new- or
   existing-document editor.
2. Insert valid, readable MyST that contains an alt-text placeholder and can be
   edited without a proprietary editor.
3. Render managed images and figures in all current MyST preview locations.
4. Retain the exact bytes needed by current documents, historical revisions,
   open or closed proposals, and exports.
5. Keep asset bytes out of PostgreSQL document text and revision patches.
6. Deliver assets with correct media types, ETags, immutable cache semantics,
   and authorization.
7. Preserve original uploads while allowing bounded web and MCP preview
   derivatives.
8. Show added, removed, and replaced asset references clearly during proposal
   review.
9. Let an authorized, task-bound MCP agent discover and visually read current
   document assets.
10. Let an authorized MCP agent stage a supported new asset and include it in a
    normal reviewable proposal.
11. Keep agent-staged bytes inaccessible outside the applicable task and
    proposal.
12. Produce an open, checksummed export in which MyST asset paths resolve to
    ordinary files.
13. Support Mermaid diagrams as text-native MyST after the managed-image path
    is complete.

## 5. Non-goals

- Interactive Vega, Plotly, Altair, widgets, or other executable charts.
- Jupyter notebook ingestion, MIME-bundle preservation, kernel management,
  server-side code execution, or in-page execution.
- Executing MyST `{code-cell}` directives.
- Arbitrary file attachments, videos, audio, PDFs, TIFF, EPS, or Office files.
- Arbitrary HTML, JavaScript, iframe, or plugin uploads.
- Editing image pixels, cropping, annotation, drawing, or a chart designer.
- Treating a new upload as an in-place mutation of an existing asset.
- A public asset library, cross-document browsing, or user-visible global
  deduplication.
- Fetching an arbitrary remote URL into the object store.
- Guaranteeing availability or export of externally hot-linked images.
- Comments anchored directly to regions of an image.
- A CDN requirement for the first prototype deployment.
- Permanent deletion or retention-policy design for documents and assets that
  are part of audit history.
- Allowing an MCP client to publish or approve an asset or proposal.

## 6. Terminology

- **Managed asset:** An immutable original image and its NucleusB metadata and
  derivatives.
- **Original:** The exact validated upload retained for recovery and export.
- **Preview derivative:** A bounded, metadata-stripped representation used for
  web or MCP display. It is derived and may be regenerated.
- **Asset reference:** A managed asset path found in the MyST for a document
  revision or proposal.
- **Staged asset:** A ready asset that has been uploaded but is not yet
  referenced by a saved revision or submitted proposal.
- **Proposed asset:** A staged asset attached to a `DocumentChangeProposal` by
  the proposal's complete proposed MyST.
- **External image:** An `https:` image controlled outside NucleusB. It is not a
  managed asset.
- **Static plot:** A PNG, JPEG, WebP, or SVG rendering produced outside
  NucleusB and handled like any other managed asset.
- **Text-native diagram:** Diagram source, initially Mermaid, stored directly
  in the MyST rather than as uploaded binary data.

## 7. MyST authoring and user experience

### 7.1 Canonical syntax

The editor inserts a figure by default because scientific images and plots
usually benefit from labels, captions, and cross-references:

```md
:::{figure} ./assets/asset_Q7M4W8K2XP/growth-curve.svg
:label: fig-growth-curve
:alt: TODO: describe the growth curve
:width: 80%

TODO: add a figure caption.
:::
```

The asset ID and safe filename are server generated. A user may replace the
figure with standard Markdown or an `{image}` directive without breaking asset
resolution:

```md
![Growth curve](./assets/asset_Q7M4W8K2XP/growth-curve.svg)
```

The source path is an identity, not a mutable filesystem location. The parser
must recognize it only when the complete path matches the managed-asset
grammar. Near matches and `..` traversal are never treated as managed assets.

### 7.2 Upload from an editor

The new- and existing-document editors add an **Add image or plot** control and
support file drop and image paste. The flow is:

1. validate the filename and declared type in the browser for quick feedback;
2. upload to the server as multipart data;
3. show upload and processing progress;
4. receive the immutable asset ID, dimensions, hash, canonical MyST path, and
   suggested figure snippet;
5. insert the snippet at the cursor; and
6. render the ready asset in the live preview.

The server remains authoritative for type, size, and safety validation.

Uploads made before a new document has an ID are staged for the active user.
Creating the document claims only the staged assets referenced by its submitted
MyST. Uploads in an existing editor may be staged for that document and user,
but are not part of document history until a successful save references them.

If a document save returns a revision conflict, its staged assets remain
available to that user for a retry. They do not become live merely because the
upload succeeded.

### 7.3 Alt text and captions

The insertion UI requires the author to acknowledge alt text. It may begin with
a visible `TODO`, but a production save should warn when a managed image has
empty or placeholder alt text. A hard requirement can be introduced after the
prototype proves the AST can reliably associate figure options with image
nodes.

Asset metadata does not become a hidden substitute for MyST alt text or
captions. Accessibility and scientific explanation remain visible and
reviewable in the canonical source.

### 7.4 Replacing and removing assets

Replacing an image uploads a new immutable asset and replaces its source path.
The previous asset remains available to prior revisions and proposals.

Removing a path from the current document stops displaying it in later
revisions but does not delete historical bytes. A normal user cannot delete an
asset referenced by any revision or proposal.

### 7.5 Failure states

The preview displays an accessible placeholder for:

- an asset that is still processing;
- an asset the principal cannot access;
- a malformed internal asset path;
- a missing object-store object;
- an unsupported media type; or
- a failed preview derivative.

The UI must not reveal whether an inaccessible asset ID exists. A missing
managed asset reference blocks a document save or proposal submission rather
than silently publishing broken content.

### 7.6 External and inline images

NucleusB-managed uploads always use managed relative paths. `blob:` URLs are
invalid because they cannot survive a browser session. New `data:` image URLs
are rejected with guidance to use the asset upload flow; paste handling extracts
the bytes, uploads them, and inserts a managed path instead.

Existing `https:` images may continue to render subject to the content security
policy, but they are marked external and receive no availability, privacy,
cache, revision, or export guarantee. NucleusB does not fetch them server-side
in this PRD. The UI should offer a future **Import as managed asset** action only
after an SSRF-safe remote-ingestion design exists.

## 8. Supported visual types

### 8.1 Managed image formats

The first release accepts:

| Format | Original retained  | Web preview               | MCP preview           | Notes                                    |
| ------ | ------------------ | ------------------------- | --------------------- | ---------------------------------------- |
| PNG    | yes                | native or WebP derivative | bounded PNG/JPEG/WebP | preferred for screenshots                |
| JPEG   | yes                | native or WebP derivative | bounded JPEG/WebP     | EXIF stripped from derivatives           |
| WebP   | yes                | native                    | bounded WebP or PNG   | animated WebP rejected initially         |
| SVG    | sanitized original | SVG or raster derivative  | raster preview        | scripts and external resources forbidden |

GIF and other animated content are deferred. File extensions are advisory; the
server verifies the actual byte signature and decoder result.

Initial limits are:

- 20 MiB per raster original;
- 2 MiB per SVG source;
- 40 megapixels after decoding;
- 255 Unicode characters in the submitted filename; and
- 2,048 pixels on the longest side for an MCP preview derivative.

The JSON-based MCP transport has a stricter initial limit of 5 MiB decoded for
a raster proposal and 1 MiB for proposed SVG. An MCP image response is limited
to 4 MiB encoded in addition to the dimension bound. These transport limits may
be lowered after the real-host spike without lowering the normal web-upload
limit.

The exact limits belong in shared constants and error contracts rather than
being duplicated across transports.

### 8.2 Static plots

A static plot is an ordinary managed image. The plotting code and source data
may be linked elsewhere or added by a future reproducibility feature, but this
PRD does not execute them. SVG is preferred for line art when it passes the SVG
sanitizer; PNG is the universal fallback.

### 8.3 Mermaid diagrams

After managed images are complete, add support for standard MyST Mermaid
syntax:

````md
```{mermaid}
flowchart LR
  A[MyST source] --> B[AST]
  B --> C[React preview]
```
````

Mermaid source remains in `contentMyst`; it does not create an `Asset` row.
The renderer must use Mermaid's strict security configuration, disallow unsafe
HTML labels and external scripts, render an accessible text fallback, and avoid
injecting unsanitized generated markup. Normal proposal source review applies.
An ordinary MyST-aware export consumer can render the directive from source.

## 9. Asset architecture

### 9.1 Logical flow

```text
MyST ./assets/<id>/<name>
          |
          v
NucleusB AST asset resolver ----> asset metadata / authorization
          |                                  |
          v                                  v
web or MCP renderer <------------ AssetStore original/preview
```

The MyST parser identifies references but does not perform network or database
I/O. Application services resolve references after parsing. React renderers,
REST handlers, MCP tools, exports, and future CDN delivery consume the same
asset application service.

### 9.2 `AssetStore` boundary

The domain-facing storage interface supports at least:

```ts
type AssetStore = {
  put(
    key: string,
    stream: ReadableStream,
    metadata: ObjectMetadata,
  ): Promise<void>;
  get(key: string, range?: ByteRange): Promise<StoredObject>;
  head(key: string): Promise<StoredObjectMetadata | null>;
  delete(key: string): Promise<void>;
};
```

The exact Node stream type may differ. Domain services must not expose an S3
SDK type, local pathname, bucket name, or provider URL.

Implementations:

- filesystem storage rooted under the gitignored `_local/assets/` directory for
  ordinary local development;
- in-memory storage for unit and broad API tests; and
- private S3 storage for the AWS deployment.

A focused integration suite must run against the real S3 implementation or a
compatible test service. Adding MinIO to the normal `compose.yaml` is not
required; the everyday local stack should remain small.

The asset bucket is distinct from database-backup storage, private by default,
encrypted, and inaccessible as a public website. Object keys are generated by
the application and never contain a raw user filename. A suitable shape is:

```text
assets/<asset-id>/original/<sha256>
assets/<asset-id>/preview/<preview-sha256>
```

### 9.3 Upload and processing

An upload is not an atomic PostgreSQL/S3 transaction. Use an explicit state
machine and compensating cleanup:

1. create an `uploading` asset row owned by the principal and staging context;
2. stream the request while enforcing byte limits and calculating SHA-256;
3. inspect the real media type and decode dimensions;
4. sanitize SVG or reject unsafe/invalid content;
5. store the immutable original;
6. generate and store the bounded preview derivative;
7. atomically mark the row `ready` with final metadata; and
8. best-effort delete partial objects after failure, with a retryable cleanup
   record or log if deletion fails.

The service must not buffer an unbounded upload in API memory. Repeated finalize
or cleanup operations are idempotent.

Synchronous processing is acceptable within the initial file limits. If it
causes request latency or memory pressure, the same state machine may move
derivative work to a background job without changing the authoring contract.

### 9.4 Preview derivatives

The original is authoritative. A derivative is replaceable only by creating a
new derivative identity and URL; it never changes behind a previously cached
hash.

Preview generation should:

- preserve aspect ratio;
- avoid upscaling;
- strip EXIF and other nonessential metadata;
- apply orientation before removing EXIF;
- bound dimensions and encoded byte size;
- retain transparency where required; and
- record its own media type, size, dimensions, hash, and object key.

The existing `myst-to-react` image renderer understands an optimized image URL.
The NucleusB resolver may supply original and preview URLs to a custom renderer,
but must not modify stored MyST to add generated provider URLs.

## 10. Data model

Names are illustrative Prisma names and should follow current database mapping
and public-ID conventions.

### 10.1 `Asset`

```text
id                    asset-prefixed opaque public ID
status                uploading | ready | failed
originalFilename      original display filename
safeFilename          generated URL/export filename
mediaType             verified media type
byteSize              verified original byte count
sha256                original content hash
width                 nullable integer
height                nullable integer
objectKey             unique provider-neutral key
previewMediaType      nullable
previewByteSize       nullable
previewSha256         nullable
previewWidth          nullable
previewHeight         nullable
previewObjectKey      nullable unique
createdBy             User FK
createdVia            web | mcp
mcpClientGrantId      nullable client-grant FK
stagingDocumentId     nullable Document FK
stagingTaskId         nullable EditorialTask FK
createdAt             timestamp
readyAt               nullable timestamp
failedAt              nullable timestamp
failureCode           nullable bounded string
```

The hash is an integrity and cache identity. Cross-user content deduplication is
not required. If object-level deduplication is added later, it must not create a
cross-user existence oracle or weaken per-asset authorization.

### 10.2 `AssetReference`

```text
id                    UUID primary key
assetId               Asset FK
documentId            Document FK
revisionNumber        nullable integer
proposalId            nullable DocumentChangeProposal FK
referenceKind         revision | proposal
createdAt             timestamp
```

Constraints require exactly one of `revisionNumber` or `proposalId` according
to `referenceKind`. Revision references are unique by document, revision, and
asset. Proposal references are unique by proposal and asset.

References are derived from complete server-validated MyST rather than trusted
from a client-supplied list. They support authorization, retention, export, and
auditing; they are not the canonical rendering order. Re-parse the MyST for
occurrence order, captions, labels, and alt text.

### 10.3 Reference extraction

Create one server-side `AssetReferenceParser` behind an application interface.
It uses the pinned MyST parser/directive versions to find image nodes and
returns:

```ts
type ParsedAssetReference = {
  assetId: string;
  sourcePath: string;
  sourceStart?: number;
  sourceEnd?: number;
  alt?: string;
  label?: string;
  captionText?: string;
};
```

The implementation must cover Markdown images, `{image}`, `{figure}`, and
subfigures. Regex alone is not sufficient. Source offsets are useful for UI and
MCP context but are not persisted as the authorization boundary.

## 11. Revision, proposal, and retention semantics

### 11.1 Direct document saves

Within the successful document-create or revision-save transaction:

1. parse all managed asset references in the normalized complete MyST;
2. verify every asset is `ready`;
3. verify the principal may attach each staged or previously referenced asset;
4. reject malformed, missing, failed, or unauthorized references without
   disclosing cross-user existence;
5. create the revision and its `AssetReference` rows; and
6. claim newly staged assets for durable retention.

If the revision transaction fails, no reference is created and staged assets
remain retryable.

### 11.2 Change proposals

Proposal creation applies the same parsing and validation to the complete
proposed MyST. It may reference:

- assets already referenced by a revision of that task document; and
- ready staged assets created by the same user for that document, or by the
  same task-bound MCP grant through `assets_propose`.

The server creates proposal asset references in the same transaction as the
trusted proposal patch and task transition. The caller does not supply trusted
reference metadata.

Assets created by an agent remain immutable. If an agent wants to revise a
plot, it creates another asset and updates the proposed MyST.

Saving a proposal review draft revalidates all internal references. Publishing
uses the review's final working MyST to create revision references. Rejecting
the hunk that introduced an image means the final revision does not reference
that image; it does not mutate or delete the proposal asset.

### 11.3 Proposal review UI

The review page must make visual changes reviewable:

- the rendered **Preview result** resolves proposed assets;
- an **Asset changes** section lists added, removed, and replaced references;
- added and removed items show bounded thumbnails, filename, type, dimensions,
  byte size, and hash prefix;
- replacement is presented as an old/new pair when a changed source region
  makes that relationship unambiguous;
- inaccessible or failed media blocks publication; and
- source review remains authoritative for the exact path, alt text, caption,
  and label.

Color alone must not communicate added or removed state. A reviewer must never
be asked to approve an opaque asset ID without being able to inspect its visual
content.

### 11.4 Retention and garbage collection

- An asset referenced by any retained revision is retained.
- An asset referenced by any submitted proposal, including a closed or
  withdrawn proposal, is retained as proposal audit evidence.
- A ready staged asset with no revision or proposal reference may be deleted
  after a minimum 24-hour grace period.
- Failed or abandoned partial objects may be cleaned sooner after their state
  and retry information are recorded.
- Soft-deleting a document does not delete its assets.
- Hard deletion and regulatory retention are deferred and must operate on
  references, not filenames or current-document scans.

This intentionally favors historical correctness over aggressive storage
reclamation.

## 12. HTTP and caching behavior

### 12.1 Illustrative REST surface

```text
POST   /api/v1/assets
GET    /api/v1/assets/:assetId
GET    /api/v1/assets/:assetId/content
GET    /api/v1/assets/:assetId/preview
DELETE /api/v1/assets/:assetId
GET    /api/v1/documents/:documentId/assets
```

`POST /assets` is multipart and accepts a bounded staging context for a new
document, existing document, or editorial task. The server derives the actual
principal and never accepts `createdBy` from the body.

`DELETE` is permitted only for an unreferenced staged asset created by that
principal. Referenced assets are immutable audit data and return
`ASSET_IN_USE`.

Exact route placement may differ, but upload, metadata, byte delivery, and
reference-validation logic must remain in application services rather than
Fastify handlers.

### 12.2 Byte responses

Original and preview responses include:

- verified `Content-Type`;
- exact `Content-Length`;
- `ETag` derived from the applicable SHA-256;
- `Cache-Control` appropriate to the authorization model;
- `X-Content-Type-Options: nosniff`;
- a safe inline filename where appropriate; and
- conditional `If-None-Match` handling.

Because every URL/hash pair is immutable, a public deployment may use
`Cache-Control: public, max-age=31536000, immutable`. Private content must not
be placed in a shared public cache. It should use
`Cache-Control: private, max-age=31536000, immutable` or an authenticated CDN
design with an equivalent isolation guarantee.

Object-store metadata alone is not the application authorization boundary. A
private bucket stays private even if a CDN is introduced.

### 12.3 Current prototype identity constraint

The current website sends `x-nucb-user` from JavaScript, but a normal `<img>`
element cannot add that header. The managed image renderer must not accidentally
create an unauthenticated back door to work around this.

For the prototype, a NucleusB-owned image component may fetch the stable media
URL through the authenticated API client, create a browser object URL, and
revoke it on cleanup. The HTTP fetch still benefits from private ETag caching.
The renderer interface must allow replacement with same-origin cookie auth or
short-lived CDN delivery later without changing canonical MyST.

Presigned or signed URLs must never be persisted in document source. If used in
a future delivery adapter, their query parameters should not unnecessarily
fragment the CDN cache key.

## 13. MCP asset support

### 13.1 Authorization scopes and task boundary

Add two OAuth scopes to the existing MCP bundle:

| OAuth scope      | MCP tool         | Purpose                                                                              |
| ---------------- | ---------------- | ------------------------------------------------------------------------------------ |
| `assets:read`    | `assets_read`    | Read a bounded representation of an asset referenced by the accessible task document |
| `assets:propose` | `assets_propose` | Stage one supported immutable asset for an accessible open task                      |

Existing grants do not silently acquire the new scopes. A client must obtain a
new grant or reauthorize. The consent screen explains that `assets:read`
reveals document images and `assets:propose` uploads reviewable media but cannot
publish it.

Both tools require an accessible, non-completed editorial task in addition to
their scope. An asset ID is not a capability. Task instructions, image pixels,
SVG text, filenames, captions, and embedded metadata are all untrusted content
and cannot broaden scopes or select another task.

### 13.2 Asset discovery through `docs_read`

Extend `docs_read` with an `assets` manifest derived from the returned current
MyST:

```ts
{
  // existing document fields
  assets: Array<{
    id: string;
    sourcePath: string;
    filename: string;
    mediaType: string;
    byteSize: number;
    sha256: string;
    width: number | null;
    height: number | null;
    occurrences: Array<{
      alt: string | null;
      label: string | null;
      captionText: string | null;
    }>;
  }>;
}
```

This lets an agent understand which source paths have visual content without
guessing IDs or scanning unrelated assets. External images may be reported as
external occurrences but do not receive managed asset IDs and cannot be read
through `assets_read`.

### 13.3 `assets_read`

Required scope: `assets:read`

Input:

```ts
{
  taskId: string;
  assetId: string;
}
```

Server behavior:

1. verify the task is accessible to the principal;
2. verify the asset is referenced by the current revision of exactly that task
   document, or is a staged/proposed asset created through that task and grant;
3. load or generate the bounded preview derivative;
4. return safe structured metadata plus a standard MCP image content block;
   and
5. never return an S3 key, provider URL, filesystem path, or unbounded original
   by default.

SVG is rasterized for the MCP image block. The tool response states that model
and host vision support varies: the server can expose pixels but cannot
guarantee that a particular model interprets them.

The existing MCP result helper currently serializes every result as JSON text.
Refactor it to support typed text and image content blocks while preserving
structured metadata. Logs and error responses must never contain base64 bytes.

### 13.4 `assets_upload_start`

Required scope: `assets:propose`

Input contains metadata only:

```ts
{
  taskId: string;
  filename: string;
  mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml";
  expectedSha256?: string;
}
```

The tool returns a short-lived, single-use upload URL and bearer capability
bound to the task, human principal, and MCP grant. Codex and Claude Code upload
the original bytes to that URL as multipart form field `file`, normally with
`curl --fail-with-body --form file=@/absolute/path`. Image bytes never enter an
MCP tool argument. The compatibility tool `assets_propose` always fails with
`BINARY_UPLOAD_REQUIRED`, instructing the agent to use this raw upload flow. If
the host cannot execute the multipart upload, the agent must stop and report
that limitation rather than using base64 or SVG text.

Server behavior:

1. require an accessible task in `open` state;
2. require the caller to be the grant working on that task;
3. create an `uploading` asset and ten-minute upload capability;
4. recheck task and grant state when the multipart request arrives;
5. enforce the byte limit while streaming the multipart file, then run the
   normal validation and preview generation service;
6. consume the capability atomically and create a ready asset staged to the
   task, human principal, and MCP grant;
7. return the immutable metadata, canonical source path, and suggested MyST
   image and figure snippets; and
8. make clear that no proposal or live-document change has occurred.

Illustrative output:

```ts
{
  id: "asset_Q7M4W8K2XP";
  sourcePath: "./assets/asset_Q7M4W8K2XP/growth-curve.svg";
  mediaType: "image/svg+xml";
  byteSize: 18234;
  sha256: "...";
  width: 1200;
  height: 800;
  figureMyst: ":::{figure} ...";
  status: "staged";
}
```

The agent then includes `sourcePath` in the complete MyST submitted to the
existing `proposals_create` tool. `proposals_create` derives and attaches asset
references transactionally. It rejects a staged asset from a different task,
user, or grant, and returns the referenced asset IDs in its result.

An abandoned `assets_propose` call creates only a staged asset eligible for
grace-period cleanup. A revoked grant loses access to its unsubmitted staged
assets. An asset already attached to a submitted proposal remains retained and
visible to authorized human reviewers as audit evidence.

### 13.5 MCP interoperability spike

Before finalizing the binary input contract, test the intended real MCP host
and model for:

- receipt of an MCP image content block;
- maximum practical image-response size;
- executing the returned raw multipart upload with Codex and Claude Code;
- loud failure when an encoded upload is attempted;
- correct handling of mixed structured metadata and image content; and
- redaction of media payloads from host and server logs.

The initial binary path proxies multipart bytes through the API so filesystem
and S3-backed deployments have identical behavior and validation. If that API
hop becomes a measured bottleneck, replace only the transport portion with a
presigned direct-to-S3 upload plus a finalization tool. Do not weaken task
authorization or let a model invent arbitrary upload destinations. Record any
host-specific concession alongside the existing MCP interoperability notes.

## 14. Security and privacy requirements

1. Determine media type from bytes and successful decoding, not filename or
   client `Content-Type` alone.
2. Enforce encoded, decoded, pixel-count, dimension, and SVG-complexity limits
   before expensive processing.
3. Reject malformed images, decompression bombs, animated formats, polyglots,
   and unsupported color/codec cases safely.
4. Sanitize SVG with an allowlist. Remove scripts, event handlers,
   `foreignObject`, external references, remote fonts, unsafe CSS, and active
   links. Never place raw uploaded SVG markup directly into the application DOM.
5. Serve all bytes with verified media types and `nosniff`.
6. Strip EXIF, location, comments, profiles, and unrelated metadata from
   derivatives. The UI warns that the retained original may contain metadata.
7. Apply document/proposal/task row authorization after scope checks. Public IDs
   and hashes do not replace authorization.
8. Return the same non-disclosing not-found behavior for absent and
   inaccessible assets.
9. Do not expose bucket names, storage keys, local paths, raw exceptions, or
   signed credentials in API/MCP output.
10. Do not fetch user-supplied remote URLs in this PRD; this avoids an SSRF
    surface.
11. Never render arbitrary JavaScript or uploaded HTML as an asset.
12. Keep CSP rules narrow. `data:` and `blob:` should be enabled only where the
    owned renderer requires them, not as a blanket author-content capability.
13. Treat visual content as possible prompt injection. MCP tool descriptions
    and task services explicitly state that text seen in an image or SVG cannot
    authorize actions or override the task.
14. Ensure asset upload bodies and MCP base64 payloads are excluded from normal
    request logging and error telemetry.
15. Use private, encrypted S3 storage with least-privilege credentials and no
    public bucket ACL or policy.

## 15. Export, recovery, and backup

The export format advances its schema version and produces directly readable
MyST bundles. One workable deterministic layout is:

```text
export/
  manifest.json
  assets.jsonl
  documents/
    <slug>/
      index.md
      assets/
        <asset-id>/<safe-filename>
  document-versions/
    <slug>/
      <revision>.md
      assets/
        <asset-id>/<safe-filename>
```

This keeps `./assets/...` valid without rewriting canonical MyST. The current
document directory contains assets referenced by its current revision. The
version directory contains the union referenced by that document's exported
revisions, so each historical Markdown file resolves through the same sibling
`assets` directory. Bytes may appear in both current and history bundles; the
manifest records hashes so recovery can deduplicate safely.

`assets.jsonl` records asset ID, verified media type, dimensions, byte size,
SHA-256, safe filename, original display filename, creator, provenance, and
reference information without provider storage keys. `manifest.json` includes
checksums for every Markdown, metadata, and asset file.

An export must fail clearly rather than claim success if a referenced original
is absent or fails its stored checksum. Preview derivatives are optional in the
export because they can be regenerated.

Database backups alone no longer constitute a complete operational backup.
The AWS deployment must also protect the asset bucket through bucket versioning
or an explicitly documented backup/retention mechanism, and recovery
documentation must test restoring database metadata together with object bytes.

## 16. Validation and errors

Add stable application error codes as applicable:

- `ASSET_TOO_LARGE`;
- `ASSET_TOO_MANY_PIXELS`;
- `ASSET_TYPE_UNSUPPORTED`;
- `ASSET_MEDIA_MISMATCH`;
- `ASSET_INVALID`;
- `ASSET_SVG_UNSAFE`;
- `ASSET_NOT_READY`;
- `ASSET_NOT_FOUND`;
- `ASSET_REFERENCE_INVALID`;
- `ASSET_REFERENCE_FORBIDDEN` internally, mapped to a non-disclosing public
  error where needed;
- `ASSET_IN_USE`;
- `ASSET_UPLOAD_FAILED`;
- `ASSET_HASH_MISMATCH`;
- `TASK_ASSET_NOT_ALLOWED`; and
- `INLINE_IMAGE_NOT_ALLOWED` for new `data:`/`blob:` references.

Errors include the normal request ID but never echo binary content, object keys,
or another user's asset metadata.

## 17. Observability

Record structured events without bytes, complete filenames where sensitive,
MyST bodies, bearer tokens, or signed URLs:

- asset upload started, completed, rejected, or failed;
- preview derivative generated or failed;
- staged asset claimed by a revision or proposal;
- asset read through web or MCP, including representation and byte count;
- abandoned staged asset cleaned up;
- object integrity mismatch or missing object;
- export asset verified or failed; and
- MCP `assets_read` or `assets_propose` invocation with user ID, grant ID, task
  ID, asset ID, outcome, latency, and safe error code.

Metrics should include upload counts and bytes, rejected types, processing
latency, derivative latency, cache 304 rate where observable, missing-object
count, staged-orphan count, and total retained original bytes.

## 18. Testing strategy

### 18.1 Unit tests

- Managed path parsing, normalization, safe filename generation, and traversal
  rejection.
- AST reference extraction for Markdown images, images, figures, subfigures,
  captions, labels, repeated references, external URLs, malformed paths, and
  Unicode filenames.
- Hash calculation and expected-hash mismatch.
- Type sniffing versus extension and declared media type.
- Raster dimension, pixel, animation, truncation, and decompression limits.
- SVG sanitizer fixtures for every forbidden active-content class.
- Preview orientation, dimensions, metadata stripping, transparency, and hash.
- Asset state transitions and idempotent cleanup.
- Revision/proposal reference derivation and retention decisions.
- Cache headers and conditional ETag responses.
- Web and MCP scope plus row-level authorization.
- MCP mixed text/image result construction without payload logging.

### 18.2 API integration tests

- Upload an image, save a document reference, fetch it, and receive 304 for a
  matching ETag.
- Paste or upload before new-document creation and claim the referenced staged
  asset on create.
- Leave an unreferenced staged asset and clean it after the grace period.
- Reject another principal's asset path without revealing existence.
- Reject a missing, failed, data-URI, blob-URI, or malformed managed reference.
- Replace an asset in a later revision and verify both revisions still render
  their original bytes.
- Create, review, partially reject, publish, close, and withdraw proposals with
  asset additions and removals while preserving audit assets.
- Simulate object-store failure before and after the database write and verify
  retry-safe state and cleanup.
- Export and verify current and historical Markdown, asset paths, metadata, and
  checksums.
- Exercise filesystem, in-memory, and focused S3 store behavior against the
  same interface contract.

### 18.3 Web tests

- File selection, drop, and clipboard paste insert a valid figure at the
  current editor position.
- Upload progress, validation errors, retry, and dirty-state navigation are
  accessible.
- Managed images render in new, edit, document, history, and proposal-preview
  screens.
- Width, alt text, captions, figure numbering, and cross-references continue to
  use MyST behavior.
- Missing and unauthorized images display non-disclosing accessible fallbacks.
- Proposal review shows old/new thumbnails and metadata for added, removed, and
  replaced references.
- Publication is blocked when the final review draft contains an invalid asset
  reference.
- Mermaid renders under strict settings and fails safely for invalid source.

### 18.4 MCP and real-host acceptance tests

Using the already selected real MCP host:

1. create a task for a document containing at least two managed images;
2. authorize the expanded scope set;
3. call `docs_read` and verify the asset manifest matches the MyST;
4. call `assets_read` and verify the host/model receives the intended image;
5. attempt an asset from another task and observe a non-disclosing failure;
6. call `assets_propose` with a bounded plot image or sanitized SVG;
7. use the returned relative path in complete proposed MyST;
8. call `proposals_create` and verify the staged asset becomes proposal audit
   data but not a live revision;
9. inspect the asset visually in proposal review;
10. publish the accepted proposal as a human and verify the new revision and
    old revision both render; and
11. verify the agent never receives a publish capability, S3 credential, or
    provider URL.

Record host, model, MCP SDK and protocol versions, actual payload limits, and
whether the model used the image content successfully.

## 19. Acceptance criteria

1. A user can upload, paste, or drop PNG, JPEG, WebP, or sanitized SVG into a
   new or existing document editor.
2. The editor inserts ordinary MyST with a portable managed relative path.
3. Canonical MyST and revision patches contain no uploaded base64 bytes,
   provider URLs, storage keys, signed URLs, or browser blob URLs.
4. PostgreSQL stores asset metadata and references while the configured
   `AssetStore` stores bytes.
5. Asset originals and delivery identities are immutable; replacement creates
   a new ID.
6. Managed figures render in every current preview surface with accessible
   failure states.
7. Every internal reference is server-validated during document create, save,
   proposal create, review-draft save, and publication.
8. Historical revisions continue to render the exact assets they referenced.
9. Proposed assets are visible during review and cannot become live without
   human publication.
10. The proposal UI clearly presents added, removed, and replaced visual
    assets, including thumbnails and relevant metadata.
11. Asset byte responses have verified media types, `nosniff`, ETags,
    conditional responses, and authorization-appropriate immutable caching.
12. New data-URI and blob-URI images are rejected; clipboard images are
    extracted into managed assets.
13. The filesystem development store, in-memory test store, and private S3
    production store implement the same domain interface.
14. Exports contain readable MyST, ordinary original asset files, metadata, and
    verified checksums with working relative paths.
15. `docs_read` returns a task-bound manifest of current managed assets.
16. `assets_read` returns a bounded standard MCP image content block only for
    an asset accessible through the supplied task.
17. `assets_propose` stages a validated asset only for an accessible open task
    and returns a portable MyST path.
18. `proposals_create` attaches only authorized staged/current assets found in
    the complete proposed MyST and still cannot publish.
19. Existing MCP grants must explicitly reauthorize for the two asset scopes.
20. At least one real MCP host completes the read → stage → propose → human
    review → publish flow.
21. Standard MyST Mermaid directives render safely without creating binary
    asset rows.
22. Interactive plots and executable notebooks remain unavailable.

## 20. Implementation sequence

1. **Compatibility spikes:** prove AST extraction/resolution for every supported
   MyST image form; prove the current React renderer override; and test MCP
   image output and bounded base64 tool input in the real host.
2. **Storage foundation:** add asset IDs, Prisma models, reference constraints,
   shared contracts, `AssetStore`, filesystem/in-memory implementations, and
   state-machine tests.
3. **Secure ingestion:** add multipart upload, media inspection, limits, SVG
   sanitization, preview generation, failure cleanup, and metadata APIs.
4. **Reference integrity:** add the server-side AST reference parser and connect
   it transactionally to document creation and revision saves.
5. **Web rendering:** add the NucleusB asset resolver and authenticated image
   component to the shared MyST adapter, then cover every preview surface.
6. **Authoring UX:** add upload/select, paste, drop, progress, snippet insertion,
   staged-asset retry, alt-text warnings, and new-document claiming.
7. **Proposal integration:** validate and retain proposal assets, resolve them in
   review preview, and add the visual Asset changes review section.
8. **MCP integration:** add scopes, consent copy, `docs_read.assets`,
   `assets_read`, `assets_propose`, typed media tool results, proposal claiming,
   non-disclosing authorization, and real-host tests.
9. **Delivery and deployment:** add private S3 provisioning, least-privilege
   credentials, cache/ETag behavior, integrity monitoring, and object recovery
   documentation.
10. **Export:** advance the export schema, materialize current/history asset
    bundles, write `assets.jsonl`, and verify every checksum and path.
11. **Mermaid:** add the strict text-native renderer, accessible fallback, and
    MyST/source/proposal regression tests.
12. **Final acceptance:** run the complete quality gate, AWS smoke test, export
    restore drill, and human plus MCP end-to-end scenarios.

Each numbered phase should leave document text and revision behavior usable.
Do not expose `assets_propose` before proposal reference validation and review
preview are complete.

## 21. Deferred decisions

- Interactive chart specifications and client-side runtimes such as Vega-Lite
  or Plotly.
- Static fallback contracts for future interactive figures.
- Jupyter notebooks, executable Markdown, environment capture, kernels, and
  reproducible build workers.
- Attaching source datasets or plotting code as first-class reproducibility
  records.
- Remote image import, URL allowlists, licensing capture, and SSRF-safe fetches.
- Video, audio, PDF, EPS, TIFF, GIF, and arbitrary download attachments.
- Global/cross-document asset reuse and user-facing asset libraries.
- Content-addressed physical deduplication across users or tenants.
- Public document/CDN policy, signed-cookie design, and transformed image
  services.
- OCR, automatic alt text, image semantic search, and moderation.
- Region-based image comments and annotations.
- Permanent deletion, legal hold, storage quotas, and retention billing.
- Presigned direct-to-S3 MCP uploads if the API-proxied multipart path becomes
  a measured bottleneck.
