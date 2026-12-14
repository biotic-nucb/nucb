# PRD-004: Document change log, revision comparison, and concurrent merge

Status: ready for implementation\
Prepared: 2026-08-26

## 1. Summary

NucleusB documents must retain a complete, immutable history comparable to Wikipedia while storing only one full copy of a document: the latest state. Every revision will store a reversible, line-oriented delta. Users will be able to browse revision metadata and compare any two revisions in a Git-style red/green diff viewer.

When an editor saves against an out-of-date revision, the backend will perform a three-way merge between:

- the revision the user began editing (`base`);
- the latest saved document (`current`); and
- the user's edited document (`proposed`).

Non-overlapping changes merge automatically. Overlapping changes are never saved silently; the API returns a structured merge conflict for the editor to resolve.

## 2. Goals

1. Preserve a complete, append-only history for every document.
2. Store exactly one full MyST Markdown body per document: the latest body.
3. Store prior history as reversible differentials rather than full document copies.
4. Reconstruct any historical revision exactly and verify it with SHA-256 hashes.
5. Allow users to compare any two revisions using a familiar Git/Wikipedia-style interface.
6. Automatically merge concurrent, non-overlapping edits.
7. Prevent overlapping edits from overwriting another user's work.
8. Preserve authorship, timestamps, and optional change summaries for audit and review.
9. Make restoring an old revision create a new revision instead of rewriting history.

## 3. Non-goals

- Real-time collaboration, live cursors, CRDTs, or operational transforms.
- Semantic or AST-aware MyST merging in the first implementation.
- Branches, pull requests, tags, or multiple current heads.
- Storing rendered HTML or editor-specific state in history.
- Editing or deleting historical revision records.
- Periodic full historical snapshots. They may be reconsidered only if measured performance requires a new product decision.

## 4. Terminology

- **Current document:** Latest full title and MyST Markdown on the `documents` row.
- **Revision:** Immutable metadata describing one saved document state.
- **Revision delta:** Reversible patch on revision N that transforms its parent, revision N − 1, into revision N.
- **Base revision:** Revision an editor loaded before making changes.
- **Proposed content:** Complete title and MyST Markdown submitted by an editor.
- **Reconstruction:** Rebuilding an old revision by applying deltas forward from empty content or inversely from the current document.
- **Comparison:** Display-only diff between two reconstructed revisions.
- **Restore:** Creating a new current revision whose contents equal an old revision.

## 5. Core storage decision

Persist deltas in chronological, forward order. Each revision directly describes the author's change from its parent into that revision.

```text
documents.content_myst = full content of revision 5

revision 1 delta: empty document -> revision 1
revision 2 delta: revision 1 -> revision 2
revision 3 delta: revision 2 -> revision 3
revision 4 delta: revision 3 -> revision 4
revision 5 delta: revision 4 -> revision 5
```

Every delta must be reversible: it retains both removed and inserted material. Therefore the backend can reconstruct revision 3 either by applying revisions 1–3 forward from known empty content, or by starting with full revision 5 and applying revisions 5 and 4 inversely. The service should choose the shorter path. Current reads require no patching.

Forward storage is canonical because it matches the direction of authorship, audit history, Git-style display, migration, and integrity verification. It does not impose a reconstruction penalty as long as deltas are reversible. Storage size is effectively the same in either direction because an authoritative reversible delta must retain both old and new material.

NucleusB owns a versioned JSON patch schema so a dependency upgrade cannot silently change persisted data. Revision 1 is a creation delta from empty content. It will naturally be close to the document size, but remains a differential rather than a second full snapshot.

## 6. Data model

### `documents`

The document row is the authoritative current state.

| Field                     | Purpose                                                     |
| ------------------------- | ----------------------------------------------------------- |
| `id`                      | 10-character document GUID (base-32, starts with a letter). |
| `slug`                    | Stable unique slug; slug history is outside this PRD.       |
| `title`                   | Current title.                                              |
| `content_myst`            | Current complete MyST Markdown.                             |
| `content_sha256`          | SHA-256 of exact normalized current content.                |
| `current_revision_number` | Monotonically increasing current revision.                  |
| Existing lifecycle fields | Creator, timestamps, and soft deletion.                     |

### `document_revisions`

Revision rows are immutable and cascade-delete with their owning document.

| Field                          | Purpose                                                                                              |
| ------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `id`                           | Revision UUID.                                                                                       |
| `document_id`                  | Owning document.                                                                                     |
| `revision_number`              | Monotonic sequence, unique per document.                                                             |
| `parent_revision_number`       | `revision_number - 1`; null for revision 1.                                                          |
| `patch`                        | Versioned, reversible JSON patch from the parent into this revision.                                 |
| `patch_format_version`         | Application patch schema version, initially 1.                                                       |
| `parent_content_sha256`        | Expected hash before applying the patch.                                                             |
| `content_sha256`               | Expected hash after applying the patch.                                                              |
| `title_changed`                | Whether this revision changed the title.                                                             |
| `previous_title`, `new_title`  | Old/new title when changed; otherwise null. This makes title history reversible in either direction. |
| `lines_added`, `lines_deleted` | Precomputed history summary counts.                                                                  |
| `change_summary`               | Optional user summary, maximum 500 characters.                                                       |
| `edit_base_revision_number`    | Revision the editor originally loaded; useful for audit.                                             |
| `created_by`, `created_at`     | Author and timestamp.                                                                                |

Constraints and indexes:

- Unique `(document_id, revision_number)`.
- Index `(document_id, revision_number DESC)`.
- Positive revision numbers.
- Required patch, patch version, parent hash, and revision hash.
- No update/delete methods for revisions in application repositories.

The patch envelope resembles:

```json
{
  "format": "nucb-line-patch",
  "version": 1,
  "newline": "lf",
  "hunks": []
}
```

The exact hunk schema lives in shared backend code and is validated before insertion or application. Do not expose a dependency's undocumented internal type as the permanent database contract.

## 7. Content normalization

- Accept UTF-8 text only.
- Normalize CRLF and CR newlines to LF before hashing, differencing, merging, or storing.
- Do not trim whitespace or implicitly add/remove a final newline.
- Hash the normalized exact content with SHA-256.
- Split into line tokens while retaining newline information so reconstruction is exact after normalization.
- Use MyST Markdown source as canonical content. Never diff rendered HTML.

## 8. Creating a document

Creation occurs in one transaction:

1. Normalize and validate the submitted MyST.
2. Store the full content on `documents` at revision 1.
3. Generate the creation delta from empty content to submitted content.
4. Insert immutable revision 1 with metadata and hashes.
5. Commit both records atomically.

The creation revision appears in history as “Document created” and can be compared with the empty state.

## 9. Saving and concurrent editing

Every update submits:

```ts
type UpdateDocumentInput = {
  baseRevision: number;
  title: string;
  contentMyst: string;
  changeSummary?: string;
};
```

The client submits complete proposed content, not a patch. Only the backend creates trusted persisted deltas.

### 9.1 Save against current

When `baseRevision` equals the observed current revision:

1. Normalize and validate the proposal.
2. Reject it as `NO_CHANGES` if title and content are unchanged.
3. Generate a reversible forward delta from current content to proposed content.
4. Atomically insert the new revision and update the document, guarded by compare-and-swap on `current_revision_number`.

### 9.2 Save against a stale revision

When `baseRevision` is older:

1. Reconstruct the exact base title and content.
2. Perform a line-based three-way merge:
   - original: base;
   - change A: current;
   - change B: proposed.
3. Automatically combine non-overlapping changes and identical overlapping changes.
4. Return a conflict without writing if changes overlap incompatibly.
5. Validate the merged MyST after a successful merge.
6. Generate the stored forward delta from the observed current content to the merged result—not from the user's base.
7. Atomically append the revision and replace the current document.

The revision has one linear parent: the current revision immediately preceding it. `edit_base_revision_number` records where the editor began, but it is not the parent.

### 9.3 Race during merge

Another save may land during reconstruction or merge. The final transaction updates only if the current revision still equals the value observed when merge began.

If compare-and-swap fails, retry against the new current state up to two times. If the document continues advancing, return `409 DOCUMENT_ADVANCED`. Never commit a patch calculated against a different current body.

Revision insertion and current replacement are one transaction. Failure leaves neither a dangling revision nor an advanced version number.

## 10. Merge collision behavior

The MVP uses line-oriented diff3 merging.

Automatically merge when:

- users changed different lines or separated regions;
- one inserted content while another changed elsewhere;
- both made the exact same change;
- one side left a region unchanged.

Report a conflict when:

- both changed the same base lines differently;
- one deleted a region the other changed;
- competing insertions at the same location cannot be ordered safely;
- a deterministic merge cannot be produced.

Merge titles independently:

- only one side changed it: use that title;
- both chose the same title: use it once;
- both chose different titles: report a title conflict.

Never automatically persist Git conflict markers such as `<<<<<<<`. A conflict response contains structured `base`, `current`, and `proposed` regions. The editor retains local work, presents a resolution UI, and submits the resolved complete document against the latest revision.

```json
{
  "code": "MERGE_CONFLICT",
  "baseRevision": 7,
  "currentRevision": 9,
  "autoMergedContentMyst": "non-conflicting regions already combined",
  "conflicts": [
    {
      "kind": "content",
      "base": "original lines",
      "current": "other user's lines",
      "proposed": "this user's lines"
    }
  ]
}
```

`autoMergedContentMyst` is response-only and may contain conflict placeholders understood by the UI. It is never persisted before all conflicts are resolved.

## 11. Historical reconstruction

To reconstruct revision R when current is N, choose the shorter valid path:

- **Forward path:** begin with known empty content and apply revision deltas 1 through R.
- **Backward path:** begin with the full current content and apply revisions N through R + 1 inversely.

For each forward step:

1. Verify the working hash equals `parent_content_sha256`.
2. Apply the patch with exact matching; fuzzy patching is disabled.
3. Verify the result equals `content_sha256`.
4. Apply `new_title` when `title_changed` is true.

For each backward step:

1. Verify the working hash equals `content_sha256`.
2. Invert and apply the patch with exact matching.
3. Verify the result equals `parent_content_sha256`.
4. Restore `previous_title` when `title_changed` is true.

Return an integrity error and log at high severity if any check fails.

Use repeatable-read semantics or verify current did not change before returning. This prevents combining a current body from one revision with another revision's patch chain.

The service may cache reconstructed results by `(documentId, revisionNumber, currentRevisionNumber)`. A cache is not authoritative storage and does not violate the latest-plus-deltas requirement.

## 12. Revision history and comparison UI

### 12.1 Entry point and list

Document view and edit pages include a visible History action linking to:

```text
/documents/:id/history
```

History lists revisions newest first with revision number, author, timestamp, summary, line counts, current indicator, and restore action. It is paginated and loading metadata does not reconstruct content.

### 12.2 Selecting two revisions

Each row has two Wikipedia-style radio controls:

- **From**: version A, normally older.
- **To**: version B, normally newer.

Defaults and behavior:

- To defaults to current; From defaults to its parent.
- Selections must satisfy From < To.
- Choosing an invalid boundary adjusts the other selection to the nearest valid revision.
- “Compare selected revisions” writes both selections to a linkable URL.

```text
/documents/:id/history?from=12&to=19
```

### 12.3 Diff presentation

The backend reconstructs both revisions and returns a display diff. The MVP is a unified line view:

- deletions use red styling and a `−` marker;
- additions use green styling and a `+` marker;
- context is neutral;
- old/new line numbers are visible;
- title changes appear above content;
- unchanged regions are collapsed but expandable;
- color is never the only signal;
- source is escaped, never interpreted as HTML;
- revision, author, and timestamp labels are clear.

This compares MyST Markdown source. Rendered-preview differencing and a side-by-side mode are deferred.

## 13. Restore

Restoring revision R never rewrites history:

1. Reconstruct R.
2. Use its title/content as a proposal against current.
3. Create a normal new revision summarized as `Restored revision R`.
4. Store a forward delta from the state current immediately before restore to the new restored state.

If current changes after the restore dialog opens, use stale-save merge rules and report conflicts rather than overwrite intervening work.

## 14. API requirements

Schemas live in `@nucb/contracts`.

- `GET /api/v1/documents/:id`: latest full document and revision number.
- `PATCH /api/v1/documents/:id`: complete proposal plus `baseRevision`.
- `GET /api/v1/documents/:id/revisions?cursor=&limit=`: paginated metadata only.
- `GET /api/v1/documents/:id/revisions/:revision`: reconstructed historical content.
- `GET /api/v1/documents/:id/compare?from=12&to=19&context=3`: metadata, title changes, and structured hunks.
- `POST /api/v1/documents/:id/restore`: target `revision`, observed `baseRevision`, and optional summary.

Reject missing, invalid, reversed, or identical comparison pairs with typed errors. Bound the `context` parameter. Never expose stored patch internals publicly.

Typed problem codes include:

- `NO_CHANGES`;
- `REVISION_NOT_FOUND`;
- `MERGE_CONFLICT`;
- `DOCUMENT_ADVANCED`;
- `PATCH_INTEGRITY_FAILURE`;
- `INVALID_MYST` when ordinary saves enforce MyST validity.

## 15. Backend dependencies

Add these to `@nucb/api`, pinned by the lockfile:

1. **`diff` (jsdiff), version 9.x**
   - Generate structured line patches and display hunks.
   - Apply patches forward and invert them for backward reconstruction.
   - ESM exports and built-in TypeScript definitions.
   - Use structured objects directly; never parse user-provided unified patches.
   - Require 8.0.3 or later because earlier affected versions had a patch parsing/application denial-of-service advisory.

2. **`node-diff3`, version 3.x**
   - Perform stale-edit three-way merges.
   - Pass arrays of lines, not strings; its default string mode splits on whitespace and would damage Markdown formatting.
   - Exclude false conflicts so identical concurrent edits are accepted once.
   - Provides ESM output and TypeScript declarations.

No browser diff dependency is required. The API returns presentation-neutral hunks and React renders a small accessible component.

Add compatibility tests around exact locked versions. Persisted patch fixtures must still reconstruct after dependency upgrades.

## 16. Patch compatibility

- `patch_format_version` is mandatory.
- Persist an application-owned JSON envelope.
- Encoding and decoding live behind `DocumentPatchCodec`.
- Test creation, exact application, reversal, and validation outside HTTP handlers.
- Dependency upgrades run fixtures for every supported format version.
- Continue reading older formats or transactionally migrate them.
- Never serialize undocumented library objects blindly.

```ts
interface DocumentPatchCodec {
  createPatch(parent: string, revision: string): StoredPatch;
  applyForward(parent: string, patch: StoredPatch): string;
  applyBackward(revision: string, patch: StoredPatch): string;
  displayDiff(from: string, to: string, context: number): DiffHunk[];
}

interface DocumentMergeService {
  merge(input: {
    base: string;
    current: string;
    proposed: string;
  }): MergeSuccess | MergeConflict;
}
```

## 17. Migration from the prototype

The current schema stores full `content_myst` on every `DocumentVersion`. Preserve history while changing its representation:

1. Introduce the new schema without dropping old data.
2. Read each document's versions ascending and validate hashes.
3. Copy the latest content/hash onto `documents`.
4. Generate each version's forward delta from its parent; revision 1 starts with empty content.
5. Insert immutable revision rows with existing authors, timestamps, and summaries.
6. Reconstruct every migrated revision and compare its hash with the original.
7. Switch application reads/writes to the new model.
8. Remove old full-copy storage only in a later migration after verification.

Make the backfill restartable or record per-document progress. Update seeds and export. Export may still emit full historical `.md` files, but reconstructs them on demand.

## 18. Performance and limits

- Current reads remain constant-time.
- Historical cost grows with delta-chain depth; this is an accepted consequence of no persisted snapshots.
- A compare request should reuse the common reconstruction walk for its two versions.
- Retain the current 2 MB normalized document limit unless changed separately.
- Add time/edit-length limits to expensive diff work where supported.
- Measure reconstruction depth/time, diff time, merge time, conflicts, retries, and integrity failures.
- If histories become slow, first add non-authoritative caching and optimize common walks. Persisted snapshots require a new product decision.

## 19. Security and reliability

- Never accept a client-generated patch.
- Validate size before diff/merge work.
- Escape diff content in the UI.
- Disable fuzzy patching and verify hashes around every application.
- Treat hash mismatch as corruption, not a best-effort display case.
- Preserve database backups; a damaged delta can affect all earlier history behind it.
- Apply document authorization to history, comparison, reconstruction, and restore.
- Log metadata and error codes, not full content or conflicts by default.

## 20. Testing

### Unit

- Forward and inverse patch round trips for empty, single-line, multiline, Unicode, trailing-space, and final-newline cases.
- Long-chain reconstruction with per-step hashes.
- Deterministic newline normalization.
- Correct display additions, deletions, context, and line numbers.
- Merge separated edits and identical edits.
- Detect modify/modify, delete/modify, and competing-insertion conflicts.
- Title merge rules.
- Old patch-format fixtures remain readable.

### API/database integration

- Creation atomically stores current content and revision 1.
- Saves store only current content plus reversible forward deltas.
- Every revision reconstructs to its original hash.
- Concurrent non-overlapping saves both survive in linear history.
- Concurrent overlaps return `MERGE_CONFLICT` without advancing history.
- Compare-and-swap races do not partially write.
- Arbitrary comparisons return correct hunks.
- Restore creates a revision without changing the source revision.
- Corrupted patches return `PATCH_INTEGRITY_FAILURE`.

### Browser

- History defaults to previous-versus-current.
- Users select valid From/To revisions and compare them.
- Comparison URLs refresh and share correctly.
- Add/delete rows have signs, line numbers, text labels, and accessible colors.
- Unchanged regions expand.
- Stale non-conflicting saves report a successful merge.
- Stale conflicts retain local work and open resolution.
- Restore creates a new current revision after confirmation.

## 21. Acceptance criteria

1. Only the latest complete content is stored per document; revisions contain deltas and metadata.
2. Every create, edit, merge, or restore creates exactly one immutable revision.
3. Any revision reconstructs exactly with SHA-256 verification.
4. Users compare any valid older A with newer B using two radio selections.
5. The viewer shows green `+` additions and red `−` deletions with accessible non-color cues.
6. Non-overlapping stale edits merge without losing either user's work.
7. Overlapping stale edits do not alter the database and return structured resolution data.
8. Races cannot duplicate/skip revision numbers or mismatch current content and its patch chain.
9. Restore creates a revision and preserves history.
10. Migration verifies every old version before full-copy history is removed.
11. Tests cover differencing, reconstruction, comparison, merging, collisions, and restore.

## 22. Implementation sequence

1. Add patch codec and merge service with fixture-heavy tests.
2. Add new schema alongside the existing history schema.
3. Implement and verify migration/backfill.
4. Move current full content to `documents` and switch create/read/save.
5. Add reconstruction, history, compare, and restore APIs.
6. Update export.
7. Build history selection and unified diff UI.
8. Add automatic merge and conflict-resolution UI.
9. Verify migration, then remove obsolete full-copy storage.
10. Complete performance, corruption, concurrency, and accessibility tests.

## 23. Decisions captured

- Linear, append-only history.
- Only current content stored in full.
- Deltas run forward from each parent to its revision and can be applied inversely.
- Clients submit complete content; backend creates patches.
- Stale saves use three-way merge.
- Conflicts require explicit resolution; conflict markers are never auto-saved.
- Comparisons are calculated on demand from reconstructed source.
- MVP is a unified MyST source diff with Wikipedia-style From/To radio selection.
- Restore creates a new revision.

## 24. References

- jsdiff: https://github.com/kpdecker/jsdiff
- jsdiff security advisory: https://github.com/kpdecker/jsdiff/security/advisories/GHSA-73rr-hh4g-fpgx
- node-diff3: https://github.com/bhousel/node-diff3
