# MyST rendering specimen

This local test document exercises the shared document renderer. **Bold**, _italic_, ~~deleted text~~, `inline code`, and [external links](https://mystmd.org/guide) should remain readable.

## Math

Inline math: $N$, $\Delta t$, and $x^2 + y^2 = z^2$.

The average rate is:

$$
\mathrm{PoPS} = \frac{N}{\Delta t}
$$

$$
\int_0^1 x^2\,dx = \frac{1}{3}
$$

## Callouts

```{note}
This note should have a visible border, background, and correctly sized icon.
```

```{warning}
This warning should look different from the note.
```

```{tip} A named tip
Useful advice with **emphasis** and $x^2$.
```

```{admonition} Expand this callout
:class: dropdown

This content is revealed when the callout is expanded.
```

## Tables and lists

| Quantity   |   Unit    |                 Meaning |
| :--------- | :-------: | ----------------------: |
| PoPS       |    s⁻¹    | Polymerase passage rate |
| $N$        | molecules |           Passage count |
| $\Delta t$ |     s     |    Observation interval |

- First bullet
- Second bullet
  - Nested bullet

1. First step
2. Second step

- [x] Checked task
- [ ] Unchecked task

Term
: A definition with an indented description.

> A block quote should be visually distinct from ordinary paragraphs.

---

## Code

```python
def rate(passages, seconds):
    return passages / seconds
```

```{code-block} python
:linenos:
:emphasize-lines: 2

def rate(passages, seconds):
    return passages / seconds
```

## Figures and diagrams

```{figure} https://example.test/diagram.png
:label: specimen-figure
:alt: A diagram used to check figure layout
:width: 320px
:align: center

A centered figure with a caption.
```

See [the figure](#specimen-figure) and [Math](#math).

```{mermaid}
flowchart LR
    A[Count passages] --> B[Divide by seconds]
    B --> C[PoPS]
```

## Footnotes

A reference with a footnote.[^specimen]

[^specimen]: This footnote text should be accessible from its reference.

## Local glossary and links

```{glossary}
Passage rate
: The number of passages per unit time.
```

See {term}`Passage rate`, [another document](/documents/doc_C8VQN2S4WY),
and [Author, year](https://doi.org/10.1000/example).
