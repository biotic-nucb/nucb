/** Canonical shared guide; seeding never overwrites later document edits. */
export const DOCUMENT_AUTHORING_GUIDE_ID = "doc_A7KRM3V9WX";

export const DOCUMENT_AUTHORING_GUIDE = {
  id: DOCUMENT_AUTHORING_GUIDE_ID,
  slug: "document-authoring-guidelines",
  title: "Document authoring guidelines",
  documentType: "document_spec",
  contentMyst: `# Document authoring guidelines

These guidelines apply to every NucleusB document, including style guides. Read them together with the style guide for the document's type. Type-specific style guides add purpose, required content, and structure; avoid repeating these shared conventions. Follow the user's task when it overrides editorial preferences, and explain material conflicts. Supported syntax and publication requirements still apply.

## Clarity and evidence

- Lead with the document's purpose and essential information. Use concise sentences, descriptive headings, consistent terminology, and explicit units. Define unfamiliar abbreviations at first use; link to published definitions when available.
- Preserve technical meaning, qualifications, provenance, and uncertainty. Distinguish observations, established facts, interpretations, and proposed work. Do not invent results, sources, identifiers, or missing details.
- Cite sources near the claims they support. Prefer primary sources; identify the relevant method, figure, section, or dataset when useful. Use descriptive links with author/year or source title. Verify that each source supports the claim; a link alone is not evidence.
- Use numbered lists for ordered procedures, bullets for parallel items, and tables for comparisons. Give figures meaningful alt text and captions that explain their relevance. Avoid formatting that depends on color alone.

## MyST primer — biotic-myst-v1

NucleusB uses UTF-8 MyST Markdown with the application's **biotic-myst-v1** profile. Prefer ordinary Markdown; MyST features available in other tools are not automatically supported here. This primer describes the supported subset.

### Markdown and links

Use one real \`# Specific title\` heading, followed by \`## Section\` and \`### Subsection\`. Separate paragraphs and block constructs with blank lines. Use \`**bold**\`, \`*emphasis*\`, \`~~deleted~~\`, inline backticks for code, \`> quotation\`, \`- item\`, and \`1. step\`. Indent nested list content under its parent. Pipe tables need a header separator row, such as \`| --- | --- |\`. Escape punctuation with a backslash when it should be literal.

Write \`[descriptive text](https://example.org/source)\`. For other NucleusB documents, use their verified canonical reader URLs returned by document search/read; never invent document IDs or use raw download/draft URLs as reader links. Relative \`.md\` links and cross-document roles are unsupported. For sources, use explicitly labeled links such as \`[Author, year](https://doi.org/10.1000/example)\`; the DOI here is illustrative, not a source to cite. Bibliography files, \`{cite}\`/\`{cite:p}\` roles, and \`[@key]\` citations are unsupported.

### Directives and roles

A directive is a fenced block: three backticks followed by \`{name}\` and an optional argument. Options use \`:option: value\` on separate lines immediately after the opening fence. Leave a blank line before the body and close with the same fence. A role is inline: \`{role}\` followed immediately by backtick-delimited content, for example \`\`{sub}\`2\` \`\`. Use a longer outer fence when nesting fenced blocks or showing literal syntax.

\`\`\`\`md
\`\`\`{note} Optional title

A short explanation with **Markdown**.
\`\`\`

\`\`\`{figure} ./assets/plot.png
:label: fig-growth
:alt: Growth rate rises with temperature up to the measured optimum
:width: 480px
:align: center

Growth measurements; state conditions, units, and source here.
\`\`\`
\`\`\`\`

Supported directives: \`admonition\`, \`attention\`, \`caution\`, \`danger\`, \`error\`, \`important\`, \`hint\`, \`note\`, \`seealso\`, \`tip\`, \`warning\`, \`dropdown\`, \`image\`, \`figure\`, \`table\`, \`list-table\`, \`code\`, \`code-block\`, \`math\`, \`glossary\`, \`mermaid\`, and \`viewer\`. Common options include \`:label:\` and \`:class:\`; images/figures accept \`:alt:\`, \`:width:\`, \`:height:\`, and \`:align:\`. Use only options supported for that directive; options do not transfer automatically between directives.

### Images, tables, code, and diagrams

Use \`![descriptive alt text](./assets/plot.png)\` for a simple image, or \`figure\` for an image with a caption and label. Put new asset files in \`assets/\`, upload them with the document, and match filenames exactly; URL-encode spaces in destinations. Preserve existing managed asset references unless replacing them. Syntax examples in this guide do not supply actual assets.

Use a pipe table for simple comparisons. A \`table\` directive wraps a table and provides a caption; a \`list-table\` expresses rows as nested lists. Fenced code takes a language such as \`python\`, \`bash\`, or \`json\`; code is displayed, never executed. \`code-block\` also supports \`:linenos:\` and \`:emphasize-lines:\`. A \`mermaid\` directive contains diagram source.

\`\`\`\`md
\`\`\`{list-table} Measurements
:header-rows: 1

* - Condition
  - Rate (s⁻¹)
* - Control
  - 2.5
\`\`\`

\`\`\`{mermaid}
flowchart LR
    A[Measure] --> B[Compare]
\`\`\`
\`\`\`\`

### Local references, math, footnotes, and terms

Put \`(growth-model)=\` on its own line before a heading or block to define an explicit local label. Link with \`[the model](#growth-model)\` or use the inline \`ref\` role; labels must be unique and targets must exist in the same document. Heading anchors are also available. \`eq\` and \`numref\` roles reference suitable labeled equations or numbered objects locally.

Use \`$x^2$\` for inline math and a blank-line-delimited \`$$\` block for display math. A \`math\` directive can label an equation. Use ordinary supported TeX commands; custom macro definitions are unsupported. Define every symbol and unit in the surrounding text.

\`\`\`\`md
(growth-model)=
## Growth model

Inline math: $r = N / t$. See [the model](#growth-model).

\`\`\`{math}
:label: eq-rate

r = \\frac{N}{t}
\`\`\`

A qualification.[^scope]

[^scope]: Explain the scope here.

\`\`\`{glossary}
Passage rate
: The number of passages per unit time.
\`\`\`

See {term}\`Passage rate\`; equation {eq}\`eq-rate\`.
Use {sub}\`2\`, {sup}\`3\`, {kbd}\`Ctrl+C\`, {chem}\`H2O\`, and {si}\`5 <\\metre>\`.
\`\`\`\`

Footnotes use \`[^name]\` and \`[^name]: text\`. The \`term\` role requires a matching term in a local \`glossary\`. Supported inline roles also include \`math\`, \`chemicalFormula\`/\`chem\`, \`subscript\`/\`sub\`, \`superscript\`/\`sup\`, \`keyboard\`/\`kbd\`, \`si\`, \`delete\`/\`del\`/\`strike\`, \`smallcaps\`/\`sc\`, and \`underline\`/\`u\`.

### Installed file viewers

Use the \`viewer\` directive only with a developer-approved installation. Call MCP \`viewers_list\`, then \`viewer_describe\` with the exact viewer slug and integer installation ID. Read every documentation \`contentUrl\` marked \`requiredForAuthoring\`. Draft opening and manifest responses include \`viewerCatalog\` with the directory URL and revision.

The directive argument is an exact reference such as \`seqviz@1\`. Provide \`:alt:\`, optional \`:label:\` and \`:caption:\`, and a height from 200 to 1200 pixels. Its JSON body contains \`inputs\` (named uploaded asset paths) and \`options\` matching that installation's settings schema. Upload each input first; submission rewrites staged filenames to managed paths. Multi-record sequence files require an explicit record identifier. SeqViz also accepts GenBank and validated feature/display settings; read its installation guide for coordinates, limits, and examples. Reader interactions are temporary. Deprecation warns but keeps old documents working; migration is an ordinary reviewed source edit. Do not guess settings, use latest aliases, supply executable code, or fetch remote input files.

### Boundaries and checks

Do not use YAML frontmatter, \`myst.yml\`, citations/bibliographies, substitutions (\`{{name}}\`), custom macros, HTML elements, includes/embeds, cross-document roles, tabs/grids/proofs, or executable cells. HTML comments and fenced syntax examples are inert. Use ordinary labeled HTTPS links for external references; special preview/xref protocols are unsupported. Validate references, assets, math, and tables using the shared analysis and submission diagnostics. The user reviews the rendered workspace; agent revisions use MCP and HTTP transfers, not browser automation. Before every resumed editing pass, reread the current source and draft comments and preserve user changes. Write progress, accomplishments, and questions in chat, not draft comments. Fix submission errors; assess warnings, including missing alt text and additional H1 headings.
`,
} as const;
