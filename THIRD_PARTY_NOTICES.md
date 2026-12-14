# Vendored software inventory

| Files                                                                                                                                                 | Provenance                                                                                      | Licenses and notices                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 58 files under [`viewers/seqviz/1/`](viewers/seqviz/1/), listed individually in the [SHA-256 manifest](viewers/seqviz/1/.biotic/upstream.sha256.json) | SeqViz 3.10.25 npm archive, verified against the published integrity and compared byte for byte | [SeqViz MIT license](viewers/seqviz/1/LICENSE), [original bundle notice](viewers/seqviz/1/dist/seqviz.min.js.LICENSE.txt), and [supplemental notices](viewers/seqviz/1/.biotic/THIRD_PARTY_NOTICES.md) |
| [`viewers/seqviz/1/.biotic/enzymes.json`](viewers/seqviz/1/.biotic/enzymes.json)                                                                      | Data extracted from the pinned SeqViz distribution                                              | [SeqViz MIT license](viewers/seqviz/1/LICENSE)                                                                                                                                                         |

The viewer build collects the corresponding license and notice texts into a
`.LICENSE.txt` file alongside each browser viewer bundle. The package lockfile
records the dependencies installed by the build. It does not vendor their
package files into the source checkout.
