# PRD-018: Installed document viewers

Status: implemented

Prepared: 2026-10-27

Implemented: 2026-10-27

## 1. Summary

Allow MyST documents to display uploaded files through JavaScript viewers
installed and approved by the Biotic developer. Authors and their agents
choose a viewer, an exact installed release, input files, and settings.

Keep all viewer distributions and integration files under one repository-root
source directory, `viewers/`. Use `viewers/directory.json` as the catalog for
the application, human documentation, and agent discovery through MCP.

Each viewer has sequential installation IDs: `1`, `2`, and so on. Documents
reference these IDs explicitly, such as `seqviz@1`. New installations coexist
with old ones. Deprecation recommends migration; it does not remove a viewer
or change existing documents.

The initial integration is SeqViz only. Installation `seqviz@1` pins upstream
SeqViz 3.10.25. JBrowseMSA and other viewers are
future integrations; the shared architecture must allow them without requiring
their implementation in this release.

## 2. Goals and limits

The work must provide:

- Reproducible, developer-controlled viewer installations.
- A catalog explaining available viewers, inputs, settings, and limitations.
- MCP discovery with release-specific schemas, examples, and reading URLs.
- One MyST directive for binding files to an installed viewer release.
- Matching behavior in editing, review, published pages, and historical pages.
- Continued operation of deprecated releases and gradual document migration.

This work does not introduce user-installed code, a plugin marketplace, a
MyST CLI migration, arbitrary JavaScript in documents, or automatic publication
of migrations. Generated PDF/Word output and linked interactions between
different viewers are outside this release.

## 3. Installation layout and identity

Use this layout:

```text
viewers/
  directory.json
  seqviz/
    1/
      package.json            # Root of the upstream distribution
      ...                     # Upstream files
      .biotic/
        adapter.ts            # Biotic integration for this release
        options.schema.json
        guide.md
    2/
      ...
```

Each numbered directory contains the upstream project's distribution root,
obtained by cloning a fixed commit, extracting a release, or an equivalent
reproducible import. It must not track a moving branch or download the latest
release during deployment. Reserve `.biotic/` for integration files so the
upstream distribution does not require another nesting level.

Prefer vendored snapshots committed to the Biotic repository, excluding nested
`.git` directories. Preserve upstream licenses and record the source URL,
exact upstream version, commit or artifact digest, and any local patches.
Pin dependencies and retain the lockfiles needed to reproduce the build.

An installation ID belongs to one viewer. `seqviz@2` means Biotic installation
2 of SeqViz, not upstream version 2. IDs are positive integers, allocated in
order and never reused. Documents cannot use `latest` or a version range.

The upstream code, adapter, parameter schema, parsing rules, and defaults for
an installation are immutable. A behavior change requires the next ID, even
when the upstream version is unchanged. Lifecycle metadata and clarifications
to documentation may be updated without changing behavior.

All releases must remain buildable side by side. The build must isolate
conflicting dependencies where necessary and serve the resulting bundles and
supporting assets from Biotic. Load viewer bundles only when needed. Merely
placing a directory on disk does not register or approve a viewer.

## 4. Viewer directory

Use JSON, consistent with the repository's package and integration manifests.
Validate `directory.json` with a schema during build and CI. Keep shared
catalog validation separate from browser-only adapter code.

The directory is the authoritative inventory. Per-release schemas and guides
may be separate files referenced by it; API responses and UI documentation
must be generated from the same inventory.

| Information           | Required content                                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------- |
| Viewer identity       | Stable slug, title, description, intended uses, recommended installation ID                    |
| Installation identity | Integer ID, distribution path, adapter entry, build identity, upstream provenance and license  |
| Lifecycle             | Active, deprecated, or disabled; reason and replacement reference when applicable              |
| Inputs                | Named roles, required/optional status, accepted formats, cardinality, and semantic constraints |
| Settings              | JSON Schema with types, defaults, allowed values, descriptions, and coordinate conventions     |
| Limits                | Tested input sizes, record/alignment limits, and relevant performance constraints              |
| Examples              | Valid directive examples for this exact installation                                           |
| Documentation         | Release-specific authoring guide and optional upstream reference URLs                          |

Input roles are part of each release's contract. SeqViz requires `sequence`.
Keep the schema capable of describing multiple named inputs for future viewers.
File extensions are hints, not proof that content is suitable. The catalog must
describe semantic requirements, such as selecting one sequence from a
multi-record FASTA file.

Documentation entries include a title, URL, purpose, and whether an agent must
read them before authoring. Serve the local guide as readable HTML and raw
Markdown at stable, release-specific URLs. Preserve these guides alongside
deprecated releases. External references supplement the local contract;
changing upstream documentation must not redefine an installed release.

The directory must advertise only implemented inputs and settings. Unknown
properties are rejected rather than passed through to the upstream library.

## 5. Discovery for people and agents

Provide a human-readable Available viewers page and an editor insertion flow.
Both show intended uses, compatible inputs, recommended releases, examples,
and documentation links. The editor writes the exact selected installation
ID, even when the author chooses the recommended release.

Add two read-only tools to the existing MCP endpoint:

| Tool              | Input                                                      | Result                                                                                                                     |
| ----------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `viewers_list`    | Optional format, intended-use query, and lifecycle filters | Matching installed viewers, release IDs, recommendations, summaries, and detail/documentation links                        |
| `viewer_describe` | Viewer slug and installation ID                            | Complete input contract, settings schema, defaults, limits, examples, documentation URLs, provenance, and lifecycle status |

List responses default to active releases and identify each viewer's
recommendation. Agents can explicitly include deprecated or disabled releases.
Describe must resolve any retained ID, including deprecated and disabled IDs.
Unknown IDs return a clear error and discovery guidance, never a substitute.

Publish the same catalog through read-only HTTP routes for the web application
and direct inspection. Catalog metadata and local viewer guides contain no
private document data and may be publicly readable. MCP calls use the existing
endpoint's authentication; no installation permission is exposed.

Include a catalog URL and catalog revision in draft-opening and manifest
responses. Update MCP instructions and the shared authoring guide to direct
agents to discover a viewer, describe its exact release, and read any required
guide before constructing a binding. Do not place every viewer's full manual
in the general MCP instructions.

API and browser builds must agree on the catalog revision and available
bundles. A deployment with missing or inconsistent releases must fail its
deployment checks rather than advertise a viewer that cannot run.

## 6. MyST binding

Add one application-owned `{viewer}` directive. Its argument is
`<viewer-slug>@<installation-id>`. Common directive options describe the
presentation; a JSON body supplies named inputs and viewer-specific settings.

```markdown
:::{viewer} seqviz@1
:label: fig-construct
:alt: Circular view of the construct sequence.
:height: 420

{
"inputs": {
"sequence": "./assets/construct.fasta"
},
"options": {
"layout": "circular"
}
}
:::
```

This example describes the proposed contract. The short asset filename stands
in for an actual managed `sourcePath` value returned by upload; draft submission
rewrites staged filenames through the existing asset workflow.

Support `label`, `alt`, optional `caption`, and bounded numeric `height` as
common options. Labels participate in existing local references. Require a
useful accessible description and retain download links to the original inputs.

The body is declarative data. Settings cannot contain callbacks, JavaScript,
module paths, credentials, or runtime model instances. The initial release
accepts managed input assets; remote input URLs and accession-based fetching
are outside scope. Documentation URLs do not grant runtime network access.

Reader interaction changes temporary browser state. It does not modify the
document. Saving a different initial view requires an explicit document edit.

## 7. Parsing, assets, and rendering

Extend the shared `@nucb/myst` support profile with the directive and a dedicated
viewer AST node. Use the same catalog/schema interpretation in browser previews
and server validation. The shared parser must not import viewer libraries,
require browser globals, or fetch inputs.

Treat every named input as an asset reference. Extend asset discovery and
source rewriting beyond the current image/link handling. References inside
the JSON body must participate in upload resolution, access checks, immutable
asset naming, retained history, deletion protection, and export. Preserve
correct source ranges and JSON escaping when rewriting paths.

Publication validation checks installation availability, input roles, settings,
asset existence/access, and supported file content. Viewer-specific content
inspection belongs in a bounded validation step outside the pure MyST parser.
Report actionable errors with source locations. Reject invalid bindings;
deprecation alone produces a warning.

The browser viewer host resolves inputs through Biotic's asset service, using
the correct published, draft, or proposal context. It then invokes the exact
approved adapter. Persist asset identities, not expiring URLs or credentials.
Apply existing access rules without exposing private inputs through the catalog.

Adapters handle mounting, updates, resizing, theme changes, and cleanup.
Contain viewer errors so one failed display does not break the document.

All viewers start inactive with a translucent "Click to interact" overlay
that appears on hover or keyboard focus. Clicking anywhere on the overlay,
or pressing Enter/Space while focused, activates the viewer. Inactive canvases
are inert; wheel and touch input scroll the document. Activation enables the
canvas and shows a visible active state. Escape, clicking
outside, or keyboard focus leaving the viewer deactivates it without changing
the document. Tab must never be trapped.

Adapters register their wheel-sensitive surfaces with the host: JavaScript
gestures consume the wheel without also scrolling the page; native scroll
containers retain scrolling at their boundaries. Unregistered space and browser
zoom gestures retain normal browser behavior. Input listeners must stay inside
the viewer host. Verify activation, dismissal, native scroll boundaries, and
independent viewers with real browser input.

Provide clear loading and failure states, the description/caption, and input
downloads. Unknown or disabled releases show an explicit fallback; they never
silently resolve to another installation.

Keep code loading restricted to the approved build map. Package required CSS,
fonts, and other support assets locally, and test under production CSP. A
distribution's own plugin or external-loading features are available only if
explicitly implemented in its adapter contract.

## 8. Initial integration: SeqViz

Support FASTA and GenBank sequence input with explicit multi-record selection.
Expose the validated declarative SeqViz settings: all four layouts, name and
molecule type, complementary strand, annotations, primers, translations,
highlights, restriction enzymes, search, colors, linear zoom, selection, and
display switches. Import exact local GenBank feature coordinates and strands.
Parse files outside the component and pass prepared data through a small adapter.

The developer authorized expanding the still-undeployed `seqviz@1` in place.
This does not create installation 2. Later deployed releases retain the
installation immutability rules above.

Keep executable callbacks, React rendering hooks, host styles, external loading,
and deprecated aliases developer-owned. Document exact accepted
formats, record identifiers, coordinate conventions for any exposed ranges,
defaults, and limits. Do not silently select the first sequence.

Choose and record a concrete upstream version before merging the integration.
Verify it with representative files in Biotic; upstream examples alone do not
establish compatibility or supported size limits. No JBrowseMSA distribution,
adapter, or alignment/tree rendering is required in this release.

## 9. Deprecation and gradual migration

Adding release `2` leaves release `1`, its dependencies, adapter, schemas,
bundles, and documentation available. Changing the recommended release affects
new insertions only. Deprecation must not block an unrelated edit to an old
document or prevent historical documents from rendering.

Mark deprecated releases with a reason, replacement reference, and migration
guidance. Existing references remain valid and show a warning in authoring
and review. Users can still deliberately reference a deprecated release.

Provide a usage report identifying affected current documents and separately
counting references in retained historical versions. Report only documents
the caller may inspect. Completing migration of current documents does not
authorize removing releases still used by history.

Migrate through ordinary document revisions and the existing review process.
Migration changes may include inputs, settings, and coordinate conversions;
replacing an ID alone is not presumed safe. Guidance must describe these
differences. Any migration helper must preview changes, validate the target
binding, report unsupported conversions, and preserve concurrent user edits.
An unattended bulk migration service is outside this release.

Reserve `disabled` for an explicit developer decision when a release must not
execute. Retain its files, identity, and documentation, show a reason and
download fallback, and report a publication error for its bindings. Disabling
is separate from ordinary deprecation and never triggers automatic substitution.

## 10. Export and recovery

Markdown exports preserve exact viewer references and all referenced input
assets. Include a catalog snapshot identifying the required installations,
schemas, provenance, and documentation references. Rewrite input paths to
resolve within the export using the existing asset export conventions.

An exported Markdown bundle does not by itself supply an interactive runtime.
Reproducing the interactive display requires the retained Biotic distribution
and build artifacts for those installations. Repository backup and recovery
must preserve all viewer source snapshots and the information needed to
rebuild them, including deprecated releases.

## 11. Acceptance criteria

The feature is complete when:

1. SeqViz runs from `viewers/seqviz/1/`, with pinned provenance and reproducible
   dependencies. No other production viewer integration is required.
2. A validated directory drives human discovery, editor insertion, HTTP
   metadata, and MCP list/describe results without conflicting definitions.
3. An agent can discover a viewer, read its exact schema and required guide,
   upload suitable inputs, and submit a valid binding without guessing options.
4. SeqViz works in editor, draft/proposal review, published pages,
   and retained historical pages under production CSP.
5. Invalid releases, malformed JSON, unsupported settings, missing inputs,
   unsuitable file content, and inaccessible assets produce useful diagnostics.
6. Input references survive upload rewriting, retained history, and export,
   including filenames requiring JSON escaping. Fixtures may exercise multiple
   named inputs without installing another production viewer.
7. A side-by-side installation test proves that installing and recommending
   `2`, then deprecating `1`, leaves documents referencing `1` unchanged and
   renderable. Fixtures may represent release `2` and conflicting dependencies;
   a second production SeqViz installation is not required for launch.
8. Usage reporting and a reviewed migration demonstrate changing a current
   document while its previous revision still uses the original viewer.
9. Loading failures and explicit disablement leave the rest of the document
   usable, with an explanation and original-file download links.

## 12. Implementation sequence

1. Define the directory schema, numbered installation conventions, provenance,
   and build checks. Import the approved SeqViz distribution.
2. Implement shared directive parsing, settings validation, asset tracking,
   and the browser viewer host with the SeqViz adapter.
3. Add MCP/HTTP discovery, release-specific guides, the catalog page, editor
   insertion, and authoring instructions from the same directory.
4. Verify side-by-side builds, deprecation, usage reporting, migration review,
   and export/recovery with the acceptance cases above.

## References

- [MyST plugins](https://mystmd.org/guide/plugins): directive and transform
  extension points. Biotic registers its extension in the embedded pipeline.
- [MyST widgets](https://mystmd.org/guide/widgets): experimental anywidget
  integration; a possible later portability path, not required for this release.
- [SeqViz](https://github.com/Lattice-Automation/seqviz): sequence component
  and input/coordinate documentation.
- [JBrowseMSA usage](https://github.com/GMOD/JBrowseMSA/blob/main/USAGE.md):
  background for a future integration; outside the initial release.
