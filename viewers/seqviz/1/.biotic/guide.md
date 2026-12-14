# SeqViz installation 1

`seqviz@1` uses SeqViz 3.10.25 to display one DNA, RNA, or protein sequence.
It accepts managed FASTA and GenBank assets and the declarative settings below.
Read MCP `viewer_describe` for the exact schemas, allowed values, and enzyme names.
Upload the file first and use its returned `sourcePath`; submission also resolves
staged filenames. No accession lookup or remote file fetching is performed.

```text
:::{viewer} seqviz@1
:label: fig-construct
:alt: Annotated construct with a promoter, coding region, and EcoRI sites.
:caption: Promoter in blue; the coding region is translated below the sequence.
:height: 500

{
  "inputs": {"sequence": "./assets/construct.fasta"},
  "options": {
    "viewer": "both",
    "name": "Example construct",
    "seqType": "dna",
    "annotations": [{"name": "Promoter", "start": 0, "end": 6, "direction": 1, "color": "#2563eb"}],
    "translations": [{"name": "CDS", "start": 6, "end": 24, "direction": 1}],
    "enzymes": ["EcoRI"],
    "zoom": {"linear": 65}
  }
}
:::
```

The example filename stands in for an uploaded asset. Its ranges require a
sequence at least 24 residues long; replace them with verified biological data.

## Input formats and records

- FASTA: `.fasta`, `.fa`, `.fna`, `.ffn`, `.faa`, `.frn`. Records begin with `>`;
  the first word is the identifier. Headers must have unique identifiers of at
  most 200 characters. Display names use up to 200 header characters.
- GenBank: `.gb`, `.gbk`, `.genbank`, `.ape`. Records use a LOCUS name, declared
  length, and ORIGIN sequence; multiple records are separated by `//`.
- Sequence bodies contain ungapped ASCII letters, without stop symbols. FASTA
  ignores whitespace; GenBank also accepts the standard ORIGIN line numbers.
- `options.record` selects an exact FASTA identifier or GenBank LOCUS name. It is required
  for multi-record files. The first record is never silently selected.

GenBank imports feature labels, strands, colors, and exact local coordinates.
`complement(...)` reverses strand; `join(...)` and `order(...)` display separate
segments with the same label. They do not infer spliced translations. GenBank's
one-based inclusive locations are converted to zero-based half-open ranges.
The `source` feature is omitted. Labels prefer `/label`, `/gene`, `/locus_tag`,
`/product`, then `/note`, and are limited to 200 characters.

Fuzzy (`<`/`>`), remote accession, and between-base (`^`) locations are rejected
rather than approximated. To use such a file's sequence, explicitly supply
`annotations: []` to omit imported features, or supply verified explicit ranges.
Supplying `annotations` always replaces imported features; omission preserves them.

## Settings

Only settings in the installation schema are accepted. Omitted settings use the
file's data or the documented default. Most names match SeqViz's native props.

| Setting          | Meaning                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `viewer`         | `linear` (default), `circular`, `both`, or `both_flip`.                                                                        |
| `layout`         | Backward-compatible alias for `viewer`. Supply only one of them.                                                               |
| `record`         | Exact record identifier for file selection.                                                                                    |
| `name`           | Override the display name.                                                                                                     |
| `seqType`        | Explicit `dna`, `rna`, or `aa`; otherwise use GenBank type or infer from letters. Short ambiguous sequences should specify it. |
| `compSeq`        | Optional aligned complementary nucleotide strand with the same length as the selected sequence.                                |
| `annotations`    | Named ranges with optional strand and color.                                                                                   |
| `primers`        | Named nucleotide ranges with direction `1` or `-1`; shown in the linear view. Optional stable `id`.                            |
| `translations`   | Named nucleotide ranges with direction `1` or `-1`; lengths must contain whole codons.                                         |
| `highlights`     | Ranges with optional colors.                                                                                                   |
| `enzymes`        | Canonical installed enzyme names such as `EcoRI`, or custom definitions. Nucleotide sequences only.                            |
| `search`         | `{ "query": "GAATTC", "mismatch": 0 }`; letters and IUPAC wildcards, not regular expressions.                                  |
| `colors`         | Palette for features without individual colors.                                                                                |
| `bpColors`       | Color map keyed by residue letter or zero-based index, for example `{ "A": "green", "12": "#ff0000" }`.                        |
| `zoom`           | `{ "linear": 65 }`, from 0 to 100; upstream default 50.                                                                        |
| `selection`      | Initial selected range with optional `clockwise`; readers may change it without changing the document.                         |
| `showComplement` | Show the complementary strand; upstream default true.                                                                          |
| `showIndex`      | Show sequence position indexes; upstream default true.                                                                         |
| `rotateOnScroll` | Allow circular rotation with the mouse wheel; upstream default true.                                                           |

Colors accept named CSS colors, hex, and numeric RGB/HSL forms. URL paints,
arbitrary CSS, and executable values are not accepted.

### Coordinates and strands

All document-authored ranges are zero-based, start-inclusive and end-exclusive:
`start: 0, end: 3` covers the first three residues. Ranges must be nonempty and
span at most one full sequence. For a feature crossing the circular origin,
either supply an extended end beyond the sequence length or an end smaller
than the start. For example, on a 100-base molecule, `start: 90, end: 10` is
normalized to `[90,110)`. Authors are responsible for the circular interpretation.

Annotations may use direction `-1`, `0`, or `1`; primers and translations require
`-1` or `1`. Translation lengths must be divisible by three after normalization.
Protein inputs cannot have nucleotide primers, translations, complements, or
enzyme digestion. Selection endpoints remain within the sequence; a selection
can cross the origin with `start > end` and the appropriate `clockwise` value.
Enzyme scan ranges are ordinary nonempty intervals within the sequence.

### Custom enzymes and search

```json
{
  "enzymes": [
    "EcoRI",
    {
      "name": "Custom cutter",
      "rseq": "GGGCCC",
      "fcut": 3,
      "rcut": 3,
      "color": "#9333ea",
      "range": { "start": 0, "end": 24 }
    }
  ],
  "search": { "query": "GAATTC", "mismatch": 1 }
}
```

Custom recognition sequences use 2–64 DNA IUPAC letters. Cut offsets are relative
to the recognition site's start and may be negative (supported range -100–100).
The schema lists all 236 installed named enzymes. Search queries contain 2–200
letters, allow 0–3 mismatches, and must retain at least two constrained positions.
Broad searches and restriction scans exceeding 4,000 candidate matches are
rejected; narrow the query, interval, or enzyme list.

## Limits and interaction

Supported limits are 1 MiB of input text, 100 records, 50,000 residues in the
selected sequence, 1,000 combined annotation/primer/translation/highlight ranges,
64 enzymes, and 64 palette colors. GenBank feature nesting is limited to 16 levels
and a single joined feature to 128 segments. These are installation limits,
not upstream maxima. Settings are validated on both server and browser.

Provide `:alt:`; optional `:caption:` supplies visible context and `:label:`
supports local references. Height is 200–1200 pixels (default 420). The original
file remains downloadable. Selection changes and other reader interactions are
transient. Reopening the document restores the authored settings.

Hover over the viewer to reveal **Click to interact**, then click anywhere on
it to enable the controls. Keyboard users can focus the overlay and press
Enter or Space. While inactive, scrolling
over the visualization scrolls the document. While active, the circular map
uses the wheel to rotate (unless `rotateOnScroll: false`), and the linear panel
scrolls internally without moving the surrounding page. Escape, clicking
outside, or moving keyboard focus outside deactivates it.
Wheel gestures outside the viewer and browser zoom gestures retain their normal
behavior. This activation policy is shared by every installed viewer; it does
not require a document option.

## Developer-owned behavior

Callbacks (`onSelection`, `onSearch`, keyboard predicates), React `children` and
`refs`, raw `style`, external font loading, and direct `seq`/`file`/`accession`
props are not document settings. The adapter owns those mechanisms and loads
sequence data through Biotic's asset service. External fonts remain disabled.
Deprecated aliases (`backbone`, `highlightedRegions`, `enzymesCustom`,
`showAnnotations`, circular zoom) are excluded; use the current data settings.

## Installation history

Installation 1 pins SeqViz 3.10.25 and the declarative settings above. After
deployment, behavior changes receive a new installation ID; earlier releases
remain available for existing documents.
