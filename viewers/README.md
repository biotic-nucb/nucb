# Installed viewers

`directory.json` is the approved inventory. The directory schema and generated
shared package drive MyST validation, HTTP/MCP discovery, and the editor.
Only SeqViz installation 1 is installed initially.

## Add an installation

1. Allocate the next positive integer under `viewers/<slug>/<id>/`. Never reuse
   an ID or overwrite an existing installation's code, defaults, or schemas.
2. Import the upstream distribution root at an exact commit/artifact. Preserve
   its license and bytes, and record provenance plus SHA-256 file checksums.
   Inventory bundled components and their notices in `.biotic/THIRD_PARTY_NOTICES.md`.
   Preserve supplemental license files under `.biotic/licenses/` when an archive
   omits the original license texts for embedded components.
3. Add `.biotic/adapter.ts`, `validate.ts`, `options.schema.json`, `guide.md`, and
   a private `package.json` with exact runtime dependencies. Root pnpm workspace
   patterns discover installation packages; the lockfile retains their graph.
4. Register the installation in `directory.json`, including named inputs,
   conservative limits, examples, provenance, and required reading. The adapter
   must export `mount(element, data, context, onError)` returning cleanup. The pure input
   validator exports `validate(inputs, options)` and prepares a viewer-specific
   data object; the host passes it to the adapter without interpreting its fields.
   Validators are bundled with their installation-local data and dependencies.
5. Run `pnpm install`, build, and verify representative files. `pnpm build`
   verifies upstream checksums, compiles settings validators without browser
   eval, generates isolated ESM bundles, and checks deployed bundle hashes.
   Each viewer bundle is distributed with its `.LICENSE.txt` companion.
   Runtime code must use local assets and work under production CSP.

The SeqViz distribution is the published npm 3.10.25 artifact, extracted
unchanged (including its bundled third-party notices). Its archive integrity
is recorded in the catalog and its file digests in `.biotic/upstream.sha256.json`.
The local adapter does not use the upstream file/accession loading API.

## Deprecate and migrate

Add the successor installation first. Change the recommendation, then mark the
old release `deprecated` with a reason and optional exact replacement. Its
bundles and guide remain available. Use the Available viewers page's usage report
to find current references and count retained historical references separately.
Migrate source through existing document drafts/review; check parameter and
record-selection changes rather than merely replacing IDs.

`disabled` is an explicit emergency stop, separate from deprecation. It retains
files and metadata, prevents execution, and leaves input download links. It
never substitutes a different release. Set the recommendation to `null` when
no active installation remains. Published documents and history must
retain their original references.

Build outputs under `src/generated*`, `dist`, and the web public viewer-bundles
directory are regenerated and ignored. Vendored upstream `dist/` directories
are tracked source and excluded from formatting/lint rewrites.

## SeqViz installation 1 configuration

The developer expanded this still-undeployed installation in place. It supports
FASTA and exact local GenBank features plus the non-deprecated declarative
settings documented in `seqviz/1/.biotic/guide.md`. The installed enzyme table
in `.biotic/enzymes.json` was extracted from the pinned upstream distribution;
the schema advertises its canonical names. No upstream files were modified.

The generic editor supports enums, strings, numbers, booleans, and JSON object
or array settings. Executable callbacks, arbitrary styling, and external loading
remain adapter-owned. Source changes under `viewers/` require rebuilding the
viewer package and refreshing the API/browser catalog before agent authoring.

## Reader interaction

Every host starts inactive. Hovering or focusing it shows a translucent
"Click to interact" overlay; clicking anywhere on that overlay enables the
canvas and focuses it. Enter or Space also activates it from keyboard focus.
Escape, a click outside, or focus moving outside returns input to the document.
Inactive canvases are inert and ignore pointer events,
so mouse wheels, trackpads, and touch gestures can scroll the surrounding page.
Activation is reader state and never changes document settings.

Adapters receive a `ViewerContext`. After rendering, call
`context.registerWheelSurface(element, behavior)` for each wheel-sensitive area
and release each registration during cleanup:

- `consume`: a JavaScript gesture such as rotation or zoom. The host cancels
  native scrolling before the library handles it. Non-cancelable events are
  withheld from the library to avoid simultaneous page scrolling and rotation.
- `scroll`: a native scroll container. The host applies
  `overscroll-behavior: contain`, retaining scrolling inside it at its boundaries.

Unregistered areas retain page scrolling. Ctrl/Command+wheel and trackpad pinch
remain browser gestures. Listeners belong inside the supplied host; adapters
must not install global keyboard/wheel handlers or trap Tab focus. Do not
disable touch page scrolling globally. The host activation contract also
applies in document previews and editors.

Use `context.registerKeyboardTarget(element)` to identify a library's local
keyboard handler. Activation focuses it; without a registration the host
canvas receives focus. Release the registration during cleanup.

Verify real wheel input while inactive, active, and outside the viewer; internal
scrolling at both boundaries; Escape and Tab dismissal; two viewers on one page;
and cleanup after navigation. The initial SeqViz adapter registers circular
rotation only when `rotateOnScroll` is enabled, and its linear native scroller.
