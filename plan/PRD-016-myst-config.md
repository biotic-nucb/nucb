# PRD-016: MyST configuration and supported formatting

Status: proposed

Prepared: 2026-10-19

## 1. Summary

Make Biotic's existing MyST formatting reliable and define the subset that
Biotic supports. Use the same interpretation of source in the browser and
server, surface actionable diagnostics, and prevent unsupported content from
being published as though it works.

Biotic is early in development. This work does not aim to implement the full
MyST document engine. Keep the current React application and embedded MyST
libraries. Features that require project configuration, bibliography services,
document inventories, external fetching, or execution belong to future work.

The first release delivers:

1. An explicit, shared MyST support profile.
2. Consistent diagnostics for people and agents.
3. Correct handling of supported titles, references, and assets.
4. Matching math dependencies and regression checks in CI.
5. Exports whose local asset paths actually resolve.

The separate, comprehensive agent authoring guidelines document will follow
after this behavior is implemented and verified. This PRD defines its future
source of truth; it does not write that document.

## 2. Current implementation and problems

Biotic stores MyST Markdown as the canonical document source. The web app uses
`myst-parser`, `myst-transforms`, and `myst-to-react`; the API uses the parser
for asset and context discovery. Biotic does not run the MyST CLI or load
`myst.yml`. Adding that file alone would not configure the current pipeline.

The review found:

- `apps/web/src/lib/myst.ts` collects MyST diagnostics in a `VFile` but returns
  only the AST. Unknown directives, bad options, broken references, duplicate
  labels, and math failures are not reported through a common validation API.
- Proposal review includes a hardcoded `validMyst: true`.
- The frontend transforms HTML into renderable nodes; the backend asset
  scanner does not. A raw HTML image can render without being tracked as an
  asset reference.
- Frontmatter renders as a YAML code block. Metadata, substitutions, math
  macros, and abbreviation settings are not applied.
- Citations parse without bibliography resolution. DOI links become URLs but
  do not provide the full MyST citation and references workflow.
- Same-document references resolve, but relative Markdown document links are
  not mapped to Biotic routes. Includes and embeds have no content resolver.
- Tabs, grids/cards, and proof directives are not registered, despite being
  described in the general MyST authoring guide.
- The installed math transform uses KaTeX 0.15.6, while the web app imports
  KaTeX 0.16.47 styles and fonts.
- Production CSP blocks external preview fetches and frames, although their
  renderer components are available.
- Export writes assets under `assets/<id>/<filename>` while current source
  can reference `assets/<canonical-name>`, leaving those references broken.
- Title extraction recognizes `# Title` inside code fences as a document
  heading.

The existing rendering foundation should be retained. At review time, all
48 web unit tests and all four focused MyST browser tests passed. The browser
tests cover common formatting, math accessibility, diagrams, footnotes, and
responsive layout, but are not run by the current CI workflow.

## 3. Goals and scope limits

### Goals

- Authors can predict which formatting will work before publishing.
- People and agents receive the same validation results for the same source.
- Every supported local asset occurrence is discovered, validated, rendered,
  and exported consistently.
- Unsupported features produce explicit feedback instead of disappearing,
  rendering misleading placeholders, or appearing to be configured.
- Existing supported formatting remains usable in document pages, editor
  previews, draft previews, and proposal review.

### Scope limits

- No MyST CLI/site-builder migration, Sphinx integration, or `myst.yml` loader.
- No plugin marketplace, user-supplied executable plugins, configurable
  feature flags, or per-document parser profiles.
- No new document metadata model, bibliography store, cross-document target
  index, remote-content proxy, or execution service.
- No new WYSIWYG editor or Antmicro editor integration.
- No PDF, Word, or other generated publication exports. Existing Markdown
  recovery/export remains in scope.
- No requirement to preserve accidental rendering of unsupported syntax.
  Keep stored source and history intact; do not silently rewrite documents.

## 4. Supported formatting for the first release

Use one named support profile, such as `biotic-myst-v1`. The name identifies
the rules used to analyze source; it does not introduce profile selection or
database migrations. Maintain an explicit inventory of supported directives,
roles, aliases, and options in code. Do not inherit new capabilities silently
when a dependency's defaults change.

| Feature                      | First-release behavior                                                                                                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Standard Markdown            | Support headings, paragraphs, links, emphasis, inline code, fenced code, lists, blockquotes, and thematic breaks.                                                                          |
| Existing Markdown extensions | Support strikethrough, task lists, pipe tables, and definition lists.                                                                                                                      |
| Admonitions and dropdowns    | Support the existing callouts, named admonitions, and dropdown behavior.                                                                                                                   |
| Code blocks                  | Support existing language highlighting, line numbers, and emphasized lines; never execute code.                                                                                            |
| Images and figures           | Support Markdown images and MyST image/figure directives, captions, labels, alt text, and existing sizing/alignment options.                                                               |
| Tables                       | Support pipe tables and locally authored table/list-table content. File-backed CSV tables are future work.                                                                                 |
| Math                         | Support inline/display math, the math directive, existing chemistry notation, equation labels, and local equation references. Use fixed application defaults.                              |
| Local references             | Support explicit labels and references to headings, figures, tables, and equations within the same document.                                                                               |
| Footnotes                    | Support numbered references, visible definitions, and existing hover/click behavior.                                                                                                       |
| Glossaries                   | Support locally defined terms and references to them within the same document.                                                                                                             |
| Simple inline roles          | Preserve existing formatting that needs no project services, such as subscript, superscript, keyboard notation, and units. Enumerate the exact supported roles and aliases in the profile. |
| Mermaid                      | Support the existing text-source diagrams, strict renderer configuration, and source fallback.                                                                                             |
| External links and images    | Support ordinary web links, explicitly labeled DOI links, and HTTPS images under the existing content policy. External content is not downloaded into exports.                             |
| Links to Biotic documents    | Support explicitly labeled links to Biotic's canonical document URLs, including the configured deployment base path. Do not add title inference or cross-document target resolution.       |
| Managed asset links          | Preserve existing supported attachment links and resolve their managed paths in previews and published pages, as with managed images. No new upload formats are introduced.                |
| Comments in source           | Preserve existing MyST source comments and inert HTML comments without displaying them. This does not enable HTML elements.                                                                |

Being recognized by `myst-parser` or having a component in `DEFAULT_RENDERERS`
does not establish support. A feature must have the needed analysis,
validation, rendering, and regression coverage.

## 5. Features explicitly deferred

These features are **future work**, not first-release completion criteria.
Detect their use and explain that Biotic does not support them yet.

| Future feature                                                                                          | First-release alternative or behavior                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| YAML frontmatter and project configuration                                                              | Use a real `# Title` heading and Biotic's existing metadata controls. Report frontmatter as unsupported; do not display it as a YAML code block. Ordinary fenced YAML examples remain valid. |
| Custom macros, abbreviation dictionaries, substitutions, and numbering schemes                          | Use supported literal content and fixed application defaults. Do not accept settings that are ignored.                                                                                       |
| BibTeX, citation roles/groups, automatic DOI citations, and generated references sections               | Use an explicitly labeled ordinary URL, such as `[Author, year](https://doi.org/...)`. No automatic citation lookup or formatting.                                                           |
| Relative document-file resolution, `{doc}`, cross-document labels, intersphinx, and `xref:` inventories | Link explicitly to the canonical Biotic document URL.                                                                                                                                        |
| Includes, embeds, file-backed tables, and imported AST content                                          | Author the necessary content directly in the document. No file or network resolution.                                                                                                        |
| Tabs, grids, cards, proof/theorem and exercise extensions                                               | Use headings, lists, tables, and supported callouts. Do not add extension packages in this release.                                                                                          |
| Raw HTML elements, HTML-based layout, iframes, video embeds, and widgets                                | Use supported MyST/Markdown formatting and ordinary links. HTML comments remain inert.                                                                                                       |
| Rich Wikipedia/GitHub/RRID previews and other external metadata fetching                                | Render ordinary explicitly labeled links. Keep the current CSP; do not open network access to make tooltips work.                                                                            |
| Notebook execution and expression evaluation                                                            | Display ordinary code examples only. Execution directives/roles are unsupported.                                                                                                             |
| Project-wide indexes, navigation generation, and document collections                                   | Use Biotic's existing application navigation and explicit links.                                                                                                                             |
| Generated PDF/Word/publication output and a MyST site build                                             | Continue using raw Markdown export/recovery.                                                                                                                                                 |

This list does not authorize other parser-default features by omission. Any
directive, role, or special protocol outside the supported profile receives
an unsupported-feature diagnostic. A future feature must be explicitly added
to the profile with tests before instructions describe it as supported.

## 6. Shared analysis and validation

Introduce a small shared source-analysis library usable by the API and web
app. Reuse the current MyST packages; keep React renderers in the web app.
The shared code must not require browser globals, filesystem access, or
network requests. Do not introduce a generic plugin framework.

Analysis must provide:

- The parsed/normalized structure needed by existing consumers.
- Structured diagnostics and the support-profile identifier.
- The document's actual title heading and local reference targets.
- Supported asset occurrences, including source ranges needed for existing
  reference rewriting and comment/source mapping.

Consumers may use separate stages of the shared analysis for efficiency,
but must agree on what source constructs mean. Expensive browser rendering
is not required for backend asset discovery. Server-side publication
validation must nevertheless detect supported math that fails to render.

### Titles

Keep Biotic's existing requirement for a level-one heading and its title
length limit. Derive the display title from the first actual document H1,
using readable text from its inline content. A heading inside a code example,
source comment, or unsupported directive is not the title. A second H1 may
produce a warning; it does not require a new document-outline system.

### HTML and assets

Defer HTML-element support rather than adding a second HTML asset-processing
pipeline. Detect actual HTML elements in authored content, report them as
unsupported, and do not convert them into active renderable elements. Code
examples containing HTML remain code. HTML comments remain inert.

For supported Markdown and MyST asset syntax, use the same interpretation
for discovery, upload rewriting, missing-asset validation, rendering, and
export. Include reference-style Markdown images/links and nested supported
content. Preserve current authorization, canonical naming, integrity checks,
and private preview behavior.

Do not fetch remote assets as part of validation. Retain existing rejection
of inline `data:`/`blob:` source assets and malformed managed paths.

### References and links

Resolve and validate targets within the current document. Duplicate explicit
labels and unresolved local references are errors. Automatic heading anchors
remain available, but repeated heading text should receive deterministic
unique anchors without being treated as duplicate explicit labels.

Ordinary document URLs and managed attachment links must resolve correctly
in all preview contexts and under the deployment base path. Relative `.md`
links and special cross-document reference syntax receive an unsupported
diagnostic rather than an incorrect browser-relative destination.

Remove rich external-link behavior from the supported profile. Keep ordinary
links usable without external fetches. An empty DOI link that depends on
automatic citation text must receive feedback asking for explicit link text.

## 7. Diagnostics and workflow behavior

Expose a common diagnostic shape in shared contracts:

- Stable application code and severity (`error` or `warning`).
- Human-readable message and a concrete correction where possible.
- Document identifier when the request concerns multiple documents.
- Source line/column range when available; document-level diagnostics may
  omit it. Locations refer to the current original Markdown source.
- Upstream MyST rule identifier when available, without making that identifier
  the only application contract.

Use the following first-release policy. Map upstream diagnostics explicitly;
do not assume that MyST's `fatal` flag alone defines Biotic policy.

| Condition                                                                                                     | Severity                                                         |
| ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Unknown or future directive, role, frontmatter, HTML element, or special reference syntax                     | Error                                                            |
| Missing/invalid title, malformed supported directive, unresolved local reference, or duplicate explicit label | Error                                                            |
| Supported math cannot render                                                                                  | Error                                                            |
| Missing, invalid, or unauthorized managed asset                                                               | Existing blocking error, surfaced consistently                   |
| Unknown or invalid optional directive option                                                                  | Warning, unless it prevents the supported construct from working |
| Missing image alt text, unknown code-highlighting language, additional H1, or Mermaid rendering failure       | Warning                                                          |

For this release, Mermaid rendering failures are browser preview warnings
with the diagram source available as fallback. Authoritative server-side
diagram validation is future work; do not add a headless-browser service
solely for this. Diagram callbacks and content scripts must never execute.
Math failures remain blocking server diagnostics.

### Browser

- Show a compact diagnostic list with severity, message, and source location
  in editors, draft previews, and proposal review.
- Keep source editable and render a best-effort preview when errors exist.
  Unsupported constructs show an understandable fallback; they never execute
  or silently disappear. A renderer exception must not crash the whole page.
- Update diagnostics for the current source, using the existing debounce
  pattern. Do not show stale results as validation of newer content.
- Display warnings without requiring an acknowledgment or approval dialog.
- Replace the hardcoded `validMyst` result with actual validation. Prefer a
  clearer field name such as `publishable` if the contract is revised.

### Saves, submission, and publication

- Saving editable draft/review work must not acquire new blockers merely
  because MyST diagnostics exist. Existing upload, integrity, title, asset,
  authorization, and concurrency constraints still apply; this PRD does not
  require relaxing those constraints or redesigning draft storage.
- Preparing a draft as ready for human review, creating a change proposal,
  directly saving published content, and accepting/publishing changes must
  reject content with blocking diagnostics. Warnings do not block.
- Revalidate the final content on the server at each publication boundary,
  including content produced by a merge. Client validation is informative,
  not authoritative. Apply checks before committing publication changes.
- Reuse existing version/ETag protections. Return diagnostics about the exact
  candidate being validated; do not validate one revision and publish another.
- Return diagnostics through existing browser and agent responses. Do not
  create a new MCP tool or transfer workflow solely for validation.
- For multi-document submission, identify every failing target and do not
  report the workspace as ready while any target has a blocking error.

Reading published content and historical revisions is never blocked by this
new policy. Preserve original source and show safe best-effort rendering
with relevant feedback. Publication validation applies to newly submitted
final content, including an edit to an existing document.

## 8. Dependencies, styling, and production behavior

Keep the existing shared preview, scoped MyST theme styles, and accessible
math output. Preserve MathML for assistive technology while keeping its copy
visually hidden through the existing KaTeX accessibility pattern; do not add
duplicate equations or remove MathML to compensate for CSS problems.

Align the KaTeX engine actually used by the math transform with the CSS and
fonts shipped by the application. Verify the transitive dependency after
installation; changing only the direct web dependency is insufficient.
Choose a compatible supported version and commit the lockfile. Do not
upgrade the entire MyST stack merely to obtain additional features.

Retain strict Mermaid rendering and SVG checks. Preserve theme scoping for
portalled reference popovers and ordinary application styling.

Use the same support profile in development and production. Do not enable
iframe components or external preview fetches in development when production
policy blocks them. No CSP relaxation is required by this release.

## 9. Portable Markdown export

Make every exported managed asset available at the relative path used by
its exported document. Prefer writing assets at their existing canonical
source paths, leaving Markdown and content hashes unchanged. Retain the
currently supported legacy managed paths where they appear in source; this
does not require a new legacy rendering mode.

Verify current documents and historical revision exports against their own
directory layouts. Preserve checksummed manifests and revision integrity.
Do not rewrite canonical stored documents merely to accommodate export.

An exported Markdown file should reference local exported bytes without
requiring Biotic's API or authentication. External URLs remain external.
This requirement covers managed assets, not conversion of application
document URLs into an offline linked website.

## 10. Documentation and later agent guidelines

Update the short existing development and MCP instructions to match the
implemented profile. Remove claims that citations, configuration, embeds,
or other future features currently work. Use JavaScript MyST guidance as
the implementation reference; the Sphinx parser is a separate implementation.

Correct the stale editor ADR, which describes a textarea fallback even
though the application now uses CodeMirror. Do not change editor technology.

Keep the profile inventory and a representative formatting specimen close
to the implementation. They will support the later agent guidelines
document. Do not build a documentation generator or complete that separate
guidelines task as part of this PRD.

## 11. Acceptance criteria and verification

1. Browser and server agree on supported constructs, extracted titles,
   asset occurrences, and validation severity for a shared fixture set.
2. Existing formatting specimen renders in document, editor, and review
   contexts without losing math, figure captions, footnotes, glossary terms,
   code formatting, or Mermaid support.
3. A document containing an unknown directive, invalid math, duplicate
   explicit label, or unresolved local reference receives actionable
   diagnostics and cannot cross a publication boundary.
4. Future syntax produces a specific unsupported-feature diagnostic.
   Frontmatter, citation syntax, HTML images, includes/embeds, tabs/grids,
   and cross-document roles have explicit negative fixtures. Fenced examples
   of those constructs do not produce unsupported-feature diagnostics.
5. A code-fenced `# Example` cannot supply the document title. A real title
   containing inline formatting has a readable display title.
6. Supported Markdown images and figure/image directives are discovered
   and rewritten consistently, including repeated occurrences, reference
   definitions, nested supported content, and private preview assets.
7. Warnings are visible and returned to agents but do not block submission
   or publication. Blocking failures identify the affected document and
   current source location when available.
8. Direct edits, draft submission, proposal creation, and final acceptance
   all use server validation. A final merge that introduces a broken local
   reference cannot bypass the publication check.
9. Published/history reads still work for source outside the new profile;
   source is preserved, unsupported content is inert, and the page remains
   usable.
10. Tests run with the configured deployment base path and production CSP.
    Canonical document links, managed image/attachment links, and local
    popovers work without external metadata fetches or frames.
11. KaTeX engine/CSS versions match. Math accessibility, font loading, and
    narrow viewport checks continue to pass.
12. An export fixture with canonical and existing legacy managed asset paths
    resolves all current and historical local asset references to exported
    bytes; manifest and revision hashes verify.
13. CI runs the focused MyST browser regression suite in addition to shared
    analysis tests and relevant API validation/export tests. Tests use local
    fixtures or mocked remote content, not external services.

Use focused fixtures for these behaviors. Exhaustive conformance to every
MyST extension, broad browser benchmarking, and an end-to-end execution
platform are not required.

## 12. Implementation sequence

1. Establish the explicit support profile and shared analysis/diagnostics;
   add positive and negative fixtures for the current supported subset.
2. Connect diagnostics and validation to existing browser, agent, and
   publication boundaries. Fix title extraction and remove misleading
   validation flags.
3. Disable unsupported active HTML/external-preview behavior, align supported
   asset/link interpretation, and fix export layouts.
4. Align math dependencies, run rendering regressions, add the focused CI
   check, and update existing short documentation.

Each step should build toward this first-release scope. Adding a deferred
feature is a separate product decision, not a prerequisite for completing
the configuration cleanup.

## 13. References

- [MyST stack and parsing/resolution/rendering architecture](https://mystmd.org/guide/overview)
- [MyST configuration](https://mystmd.org/guide/configuration)
- [MyST frontmatter](https://mystmd.org/guide/frontmatter)
- [MyST citations and bibliography](https://mystmd.org/guide/citations)
- [MyST tabs, cards, and grids](https://mystmd.org/guide/dropdowns-cards-and-tabs)
- [KaTeX engine and stylesheet compatibility](https://katex.org/docs/issues)
- [Existing MyST pipeline](../apps/web/src/lib/myst.ts)
- [Shared preview/editor](../apps/web/src/components/MystDocumentEditor.tsx)
- [Asset reference discovery](../apps/api/src/modules/assets/references.ts)
- [Markdown export](../apps/api/src/export.ts)
- [Existing rendering specimen](../apps/web/e2e/fixtures/myst-rendering.md)
