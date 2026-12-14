# SeqViz 3.10.25 notices

The original npm archive contains 58 files, all listed in
[`upstream.sha256.json`](upstream.sha256.json). This includes the upstream
[`LICENSE`](../LICENSE), readme, package manifest, declarations, JavaScript,
source maps, and [`seqviz.min.js.LICENSE.txt`](../dist/seqviz.min.js.LICENSE.txt).
The original files match the published archive byte for byte. The accompanying
enzyme data was extracted from the same upstream distribution.
[SeqViz 3.10.25 provenance](https://github.com/Lattice-Automation/seqviz/tree/7a0e8f4c45ad5f4d076178f54f08f071e91d7b6a)

## Bundled dependencies

- [`licenses/standalone/`](licenses/standalone/) preserves the license texts for
  the React 19.3.0 family, Scheduler 0.28.0, the Lattice resize detector,
  es-toolkit, seqparse, the node-fetch browser entry, fast-xml-parser, and Web
  Font Loader used by the upstream `seqviz.min.js`. These are MIT-licensed
  except Web Font Loader, which uses Apache-2.0. The exact versions come from
  the release's [package lockfile](https://github.com/Lattice-Automation/seqviz/blob/3.10.25/package-lock.json).
- [`licenses/xml-parser-embedded/`](licenses/xml-parser-embedded/) preserves
  the texts for dependencies already compiled into fast-xml-parser 5.7.1
  (upstream standalone) and 5.11.2 (NucleusB browser bundle). These entries are
  from the parsers' own source maps and build lockfiles. The MIT license for
  `@nodable/entities` comes from the corresponding repository commits, because
  its npm archives omit it. [Parser 5.7.1 lockfile](https://github.com/NaturalIntelligence/fast-xml-parser/blob/0f08303189d541b08401d15a7137dc238a815fa7/package-lock.json),
  [parser 5.11.2 lockfile](https://github.com/NaturalIntelligence/fast-xml-parser/blob/80e88a848b073fd630bc181291a24922c6d1e839/package-lock.json),
  [Nodable 2.1.0 license](https://github.com/nodable/val-parsers/blob/f1c61a65e7b967c17b13822ef71e91bd25f17ce2/LICENSE),
  [Nodable 3.1.0 license](https://github.com/nodable/val-parsers/blob/ac48e7ea591da372be023a481875c747535812b3/LICENSE).
- NucleusB bundles the upstream browser entry with dependencies pinned in
  `.biotic/package.json` and the project lockfile. The browser build adds the
  original license and notice files from the resolved packages, including
  es-toolkit's `NOTICE` and the Apache-2.0 text for Web Font Loader.

## Source excerpts identified by the upstream source maps

| Upstream file     | Attribution and terms                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/debounce.ts` | [David Walsh's debounce article](https://davidwalsh.name/javascript-debounce-function) credits Underscore. The page licenses code under MIT. See the [article's MIT notice](licenses/source-excerpts/David-Walsh-MIT.txt) and the [Underscore license](licenses/source-excerpts/Underscore-MIT.txt).                                                                                    |
| `src/isEqual.ts`  | Adapted from [Paul Roub's answer](https://stackoverflow.com/a/25456134). Its 2014 revision is CC BY-SA 3.0, and Stack Overflow reports CC BY-SA 4.0 for the current answer. Both texts are preserved.                                                                                                                                                                                   |
| `src/sequence.ts` | Credits [Keith William Horwood's NtSeq](https://github.com/keithwhor/NtSeq/blob/master/lib/nt.js), with its [MIT license](licenses/source-excerpts/NtSeq-MIT.txt), and [Nami Joshi's answer](https://stackoverflow.com/a/57355127), under CC BY-SA 4.0. A separate comment cites a [Harvard sequence utility](http://arep.med.harvard.edu/labgc/adnan/projects/Utilities/revcomp.html). |
| `src/pSBC.ts`     | Credits [PimpTrizkit's pSBC](<https://github.com/PimpTrizkit/PJs/wiki/12.-Shade,-Blend-and-Convert-a-Web-Color-(pSBC.js)>). The source repository publishes [LGPL-3.0](https://github.com/PimpTrizkit/PJs/blob/master/LICENSE). The supplemental files preserve that text and the referenced GPL-3.0 terms.                                                                             |

See the original `.map` files for the attribution comments. The
[`source-excerpts`](licenses/source-excerpts/) directory preserves the original
or referenced license terms. [Stack Overflow licensing policy](https://stackoverflow.com/help/licensing)
