import { viewerDirective, viewerInputSpans } from "./viewer.js";
export { collectViewerBindings } from "./viewer.js";
import type { ViewerBinding } from "@nucb/viewers";
import {
  MANAGED_ASSET_PATH_PATTERN,
  CANONICAL_ASSET_PATH_PATTERN,
} from "./assets.js";
export * from "./assets.js";
import { createTokenizer, tokensToMyst, mystParse } from "myst-parser";
import type { GenericParent } from "myst-common";
import { normalizeLabel } from "myst-common";
import {
  ReferenceState,
  basicTransformationsPlugin,
  mathPlugin,
  glossaryPlugin,
  indexIdentifierPlugin,
  footnotesPlugin,
  enumerateTargetsPlugin,
  resolveReferencesPlugin,
  keysPlugin,
  linksPlugin,
} from "myst-transforms";
import { unified } from "unified";
import { VFile } from "vfile";
import type { MystDiagnosticData } from "@nucb/contracts";
import {
  CODE_LANGUAGES,
  DIRECTIVES,
  ROLES,
  SUPPORT_PROFILE,
} from "./profile.js";
export { DIRECTIVES, ROLES, SUPPORT_PROFILE } from "./profile.js";
export type { MystDiagnosticData } from "@nucb/contracts";

type Point = { line: number; column: number };
export type SourceNode = {
  type: string;
  binding?: ViewerBinding;
  bodyStartLine?: number;
  name?: string;
  value?: string;
  url?: string;
  args?: string;
  alt?: string;
  label?: string;
  identifier?: string;
  html_id?: string;
  depth?: number;
  lang?: string;
  implicit?: boolean;
  error?: boolean;
  options?: Record<string, unknown>;
  children?: SourceNode[];
  position?: { start: Point; end: Point };
};
export type AssetOccurrence = {
  sourcePath: string;
  image: boolean;
  viewerRef?: string;
  viewerRole?: string;
  sourceStart?: number;
  sourceEnd?: number;
  alt?: string;
  label?: string;
  captionText?: string;
  position?: SourceNode["position"];
};
export const readableText = (node: SourceNode): string =>
  node.value ?? node.alt ?? (node.children ?? []).map(readableText).join("");
function walk(
  node: SourceNode,
  fn: (node: SourceNode, ancestors: SourceNode[]) => void,
  ancestors: SourceNode[] = [],
) {
  fn(node, ancestors);
  for (const child of node.children ?? [])
    walk(child, fn, [...ancestors, node]);
}
function fallback(node: SourceNode, message: string) {
  const source = node.value || node.args || node.name || "";
  node.type = [
    "mystRole",
    "mystRoleError",
    "link",
    "cite",
    "citeGroup",
  ].includes(node.type)
    ? "inlineCode"
    : "code";
  node.lang = "text";
  node.value = `${message}\n${source}`;
  delete node.children;
  delete node.url;
}
const localReference = (url: string) => url.startsWith("#");
const specialProtocol = /^(?:xref|wiki|wikipedia|github|rrid|inv|myst|doi):/i;

/** Cheap source stage shared by title extraction, asset ingestion and full validation.
 * Unsupported wrappers are removed before any render transforms; their children
 * cannot contribute headings, labels, assets, HTML or external services.
 */
export function parseMystSource(content: string, documentId?: string) {
  const file = new VFile();
  const diagnostics: MystDiagnosticData[] = [];
  const add = (
    code: string,
    severity: "error" | "warning",
    message: string,
    node?: SourceNode,
    ruleId?: string,
  ) => {
    diagnostics.push({
      code,
      severity,
      message,
      documentId,
      range: node?.position
        ? {
            start: node.position.start,
            end:
              node.position.end.line < node.position.start.line
                ? node.position.start
                : node.position.end,
          }
        : undefined,
      ruleId,
    });
  };
  const extensions = {
    smartquotes: true,
    colonFences: true,
    frontmatter: true,
    math: true,
    footnotes: true,
    citations: true,
    deflist: true,
    tasklist: true,
    tables: true,
    blocks: true,
    strikethrough: true,
  };
  // Inspect options before the parser expands its built-in directive specs.
  // Unlisted options cannot silently acquire behavior after a dependency update.
  const chars = content.split("");
  const lineOffsets = [0];
  for (let i = 0; i < content.length; i++)
    if (content[i] === "\n") lineOffsets.push(i + 1);
  let tree: SourceNode;
  try {
    const tokenizer = createTokenizer({ extensions });
    const raw = tokensToMyst(
      content,
      tokenizer.parse(content, {}),
    ) as unknown as SourceNode;
    const restrict = (node: SourceNode) => {
      if (node.type === "code" || node.type === "inlineCode") return;
      if (node.type === "mystDirective") {
        if (!Object.hasOwn(DIRECTIVES, node.name ?? "")) return;
        const allowed = DIRECTIVES[node.name!]!;
        for (const option of node.children?.filter(
          (item) => item.type === "mystOption",
        ) ?? []) {
          if (allowed.includes(option.name ?? "")) continue;
          const deferred = [
            "file",
            "url",
            "macro",
            "macros",
            "enumerator",
            "number",
            "kind",
            "placeholder",
            "remove-input",
            "remove-output",
          ].includes(option.name ?? "");
          add(
            node.name === "viewer"
              ? "VIEWER_OPTION_INVALID"
              : deferred
                ? "MYST_UNSUPPORTED_FEATURE"
                : "MYST_OPTION_INVALID",
            deferred || node.name === "viewer" ? "error" : "warning",
            `Option '${option.name}' is not supported for '${node.name}'. Remove this option.`,
            option,
            "directive-options-correct",
          );
          if (option.position) {
            const start = lineOffsets[option.position.start.line - 1] ?? 0;
            const end =
              lineOffsets[option.position.start.line] ?? content.length;
            // Colon option lines are blanked without changing source positions.
            if (/^\s*:[^:]+:/.test(content.slice(start, end)))
              for (let i = start; i < end; i++)
                if (chars[i] !== "\n" && chars[i] !== "\r") chars[i] = " ";
          }
        }
        if (
          ["code", "code-block", "math", "mermaid", "viewer"].includes(
            node.name!,
          )
        )
          return;
      }
      for (const child of node.children ?? []) restrict(child);
    };
    restrict(raw);
    tree = mystParse(chars.join(""), {
      vfile: file,
      extensions,
      directives: [
        viewerDirective((issue, node) =>
          add(issue.code, issue.severity, issue.message, node),
        ),
      ],
    }) as unknown as SourceNode;
  } catch (error) {
    add(
      "MYST_PARSE_INVALID",
      "error",
      `MyST could not parse this source: ${error instanceof Error ? error.message : String(error)}`,
    );
    tree = {
      type: "root",
      children: [{ type: "code", lang: "text", value: content }],
    };
  }
  const explicit = new Map<string, SourceNode>();
  const lines = content.split("\n");
  function sanitize(node: SourceNode, parent?: SourceNode) {
    if (!node.position && parent?.position) node.position = parent.position;
    if (
      node.type === "mystDirective" ||
      node.type === "mystRole" ||
      node.type === "mystDirectiveError" ||
      node.type === "mystRoleError"
    ) {
      const directive = node.type.includes("Directive");
      if (
        directive
          ? !Object.hasOwn(DIRECTIVES, node.name ?? "")
          : !ROLES.includes(node.name ?? "")
      ) {
        const message = `Unsupported ${directive ? "directive" : "role"} '${node.name}' in ${SUPPORT_PROFILE}. Use headings, literal text, supported callouts or an explicitly labeled URL.`;
        add("MYST_UNSUPPORTED_FEATURE", "error", message, node);
        fallback(node, message);
        return;
      }
      if (directive)
        for (const option of Object.keys(node.options ?? {})) {
          if (!DIRECTIVES[node.name!]!.includes(option)) {
            const deferred = [
              "file",
              "url",
              "macro",
              "macros",
              "enumerator",
              "number",
              "kind",
              "placeholder",
              "remove-input",
              "remove-output",
            ].includes(option);
            add(
              node.name === "viewer"
                ? "VIEWER_OPTION_INVALID"
                : deferred
                  ? "MYST_UNSUPPORTED_FEATURE"
                  : "MYST_OPTION_INVALID",
              deferred || node.name === "viewer" ? "error" : "warning",
              `Option '${option}' is not supported for '${node.name}'. Remove this option.`,
              node,
            );
            if (deferred) {
              fallback(node, "Unsupported directive configuration");
              return;
            }
          }
        }
    }
    if (
      node.type === "code" &&
      node.lang === "yaml" &&
      node.position?.start.line === 1 &&
      lines[0]?.trim() === "---"
    ) {
      add(
        "MYST_FRONTMATTER_UNSUPPORTED",
        "error",
        "YAML frontmatter is not supported. Use a # Title heading and Biotic metadata controls.",
        node,
      );
      fallback(node, "Unsupported YAML frontmatter");
      return;
    }
    if (
      ["math", "inlineMath"].includes(node.type) &&
      /\\(?:newcommand|renewcommand|providecommand|def|gdef|edef|xdef|let|global)\b/.test(
        node.value ?? "",
      )
    ) {
      add(
        "MYST_MACRO_UNSUPPORTED",
        "error",
        "Custom math macros are not supported. Use literal KaTeX expressions with application defaults.",
        node,
      );
      fallback(node, "Unsupported custom math macro");
      return;
    }
    if (
      node.type === "text" &&
      parent?.type !== "inlineCode" &&
      /\{\{[^}]+\}\}/.test(node.value ?? "")
    )
      add(
        "MYST_SUBSTITUTION_UNSUPPORTED",
        "error",
        "Substitutions are not supported. Write the literal content instead.",
        node,
      );
    if (node.type === "html") {
      if (!(node.value ?? "").replace(/<!--[\s\S]*?-->/g, "").trim()) {
        node.type = "text";
        node.value = "";
        return;
      }
      add(
        "MYST_HTML_UNSUPPORTED",
        "error",
        "HTML elements are not supported. Use Markdown images, links or MyST formatting.",
        node,
      );
      // Inline HTML must stay an inert text node; block HTML gets a source fallback.
      if (parent?.type === "paragraph") {
        node.type = "text";
      } else fallback(node, "Unsupported HTML");
      return;
    }
    if (["cite", "citeGroup", "mystBlock"].includes(node.type)) {
      add(
        "MYST_UNSUPPORTED_FEATURE",
        "error",
        "Citations and project configuration are not supported. Use literal text or an explicitly labeled URL.",
        node,
      );
      fallback(node, "Unsupported MyST feature");
      return;
    }
    if (node.type === "si" && node.error)
      add(
        "MYST_CONSTRUCT_INVALID",
        "error",
        "Invalid units role. Use a number and units, for example {si}`5 <\\metre>`.",
        node,
      );
    if (node.url) {
      if (
        node.type === "image" &&
        (/^(?:#|\/\/)/.test(node.url) || /^http:/i.test(node.url))
      ) {
        add(
          "MYST_IMAGE_URL_UNSUPPORTED",
          "error",
          "Image embeds and insecure URLs are unsupported. Upload a managed image or use an HTTPS image URL.",
          node,
        );
        fallback(node, "Unsupported image destination");
        return;
      }
      if (/^(?:data|blob):/i.test(node.url)) {
        add(
          "INLINE_IMAGE_NOT_ALLOWED",
          "error",
          "Inline data/blob assets are not allowed. Upload the file instead.",
          node,
        );
        fallback(node, "Invalid inline asset");
        return;
      }
      if (
        specialProtocol.test(node.url) ||
        (/^[a-z][a-z0-9+.-]*:/i.test(node.url) &&
          !/^(?:https?|mailto|tel):/i.test(node.url)) ||
        (/\.md(?:[#?]|$)/i.test(node.url) &&
          !/^(?:https?:\/\/|\/)/i.test(node.url) &&
          !CANONICAL_ASSET_PATH_PATTERN.test(node.url) &&
          !MANAGED_ASSET_PATH_PATTERN.test(node.url)) ||
        (/^[^#]+#/.test(node.url) && !/^(?:https?:|\/)/i.test(node.url))
      ) {
        add(
          "MYST_LINK_UNSUPPORTED",
          "error",
          "Cross-document and special reference syntax is not supported. Use an explicitly labeled canonical Biotic document URL or https://doi.org/ URL.",
          node,
        );
        fallback(node, "Unsupported link");
        return;
      }
      if (
        node.type === "link" &&
        !readableText(node).trim() &&
        !localReference(node.url)
      ) {
        add(
          "MYST_LINK_TEXT_REQUIRED",
          "error",
          "Provide explicit link text, for example [Author, year](https://doi.org/...).",
          node,
        );
      }
    }
    // Explicit labels occur on targets and on expanded directive results, never
    // on the directive wrapper itself. Implicit headings are handled separately.
    if (
      (node.type === "mystTarget" ||
        (node.identifier &&
          node.label &&
          ![
            "crossReference",
            "footnoteReference",
            "footnoteDefinition",
          ].includes(node.type))) &&
      node.label
    ) {
      const key = normalizeLabel(node.label)?.identifier ?? node.label;
      if (explicit.has(key))
        add(
          "MYST_DUPLICATE_LABEL",
          "error",
          `Duplicate explicit label '${node.label}'. Give each target a unique label.`,
          node.position ? node : parent,
        );
      else explicit.set(key, node);
    }
    if (
      node.type === "code" &&
      node.lang &&
      !CODE_LANGUAGES.includes(node.lang.toLowerCase())
    )
      add(
        "MYST_CODE_LANGUAGE_UNKNOWN",
        "warning",
        `Unknown code-highlighting language '${node.lang}'. Use a known language or a plain text fence.`,
        node,
      );
    if (node.type === "image" && !node.alt?.trim())
      add(
        "MYST_IMAGE_ALT_MISSING",
        "warning",
        "Add descriptive image alt text.",
        node.position ? node : parent,
      );
    for (const child of node.children ?? []) sanitize(child, node);
  }
  sanitize(tree);
  const headings: SourceNode[] = [];
  walk(tree, (node) => {
    if (node.type === "heading" && node.depth === 1) headings.push(node);
  });
  const title = headings[0] ? readableText(headings[0]).trim() : undefined;
  if (!title)
    add(
      "DOCUMENT_TITLE_REQUIRED",
      "error",
      "Document content must contain a level-one heading like '# Title'.",
    );
  else if (title.length > 200)
    add(
      "DOCUMENT_TITLE_TOO_LONG",
      "error",
      "Document title must be at most 200 characters.",
      headings[0],
    );
  for (const heading of headings.slice(1))
    add(
      "MYST_ADDITIONAL_H1",
      "warning",
      "Use one level-one title; change this heading to ##.",
      heading,
    );
  const assets = collectAssets(content, tree, (node) =>
    add(
      "VIEWER_SOURCE_INVALID",
      "error",
      "Could not locate viewer input paths in source. Rewrite the directive using a fenced JSON body.",
      node,
    ),
  );
  return { tree, file, diagnostics, title, assets, explicit, add };
}

/** Destination ranges refer to original bytes, including reference definitions.
 * Repeated reference-style uses intentionally share their definition range.
 */
function collectAssets(
  content: string,
  tree: SourceNode,
  sourceError: (node: SourceNode) => void,
): AssetOccurrence[] {
  const offsets = [0];
  for (let i = 0; i < content.length; i++)
    if (content[i] === "\n") offsets.push(i + 1);
  const cursors = new Map<number, number>();
  const codeLines = new Set<number>();
  walk(tree, (node) => {
    if (node.type !== "code" || !node.position) return;
    for (let n = node.position.start.line; n <= node.position.end.line; n++)
      codeLines.add(n);
  });
  const assets: AssetOccurrence[] = [];
  walk(tree, (node, ancestors) => {
    if (node.type === "viewer" && node.binding && node.value) {
      const bodyLines = node.value.split("\n");
      const rawLines = content.split("\n");
      try {
        for (const span of viewerInputSpans(node.value)) {
          const prefix = node.value.slice(0, span.start);
          const lineIndex = prefix.split("\n").length - 1;
          const column = span.start - (prefix.lastIndexOf("\n") + 1);
          const sourceLine =
            (node.bodyStartLine ?? node.position?.start.line ?? 1) + lineIndex;
          const rawLine = rawLines[sourceLine - 1] ?? "";
          const indent = rawLine.lastIndexOf(bodyLines[lineIndex]!);
          const sourceStart =
            indent < 0
              ? undefined
              : (offsets[sourceLine - 1] ?? 0) + indent + column;
          if (sourceStart === undefined) sourceError(node);
          assets.push({
            sourcePath: span.value,
            image: false,
            viewerRef: node.binding.ref,
            viewerRole: span.role,
            sourceStart,
            sourceEnd:
              sourceStart === undefined
                ? undefined
                : sourceStart + span.end - span.start,
            position: node.position,
            alt: node.alt,
            label: node.label,
          });
        }
      } catch {
        /* Invalid JSON is already diagnosed by the directive. */
      }
      return;
    }
    if (!["image", "link"].includes(node.type) || !node.url) return;
    const figure = [...ancestors]
      .reverse()
      .find(
        (item) =>
          item.type === "mystDirective" &&
          ["figure", "image"].includes(item.name ?? ""),
      );
    const position = node.position ?? figure?.position;
    const startLine = position?.start.line;
    let sourceStart: number | undefined;
    let sourcePath = node.url;
    const comparable = (value: string) => {
      const unescaped = value
        .replace(/\\([\\`*{}[\]()#+.!_ >-])/g, "$1")
        .replace(/&amp;/g, "&");
      try {
        return decodeURIComponent(unescaped);
      } catch {
        return unescaped;
      }
    };
    const same = (value: string) => comparable(value) === comparable(node.url!);
    type Destination = { raw: string; start: number; end: number };
    const destination = (
      from: number,
      limit: number,
    ): Destination | undefined => {
      let at = from;
      while (at < limit && /\s/.test(content[at]!)) at++;
      const angle = content[at] === "<";
      if (angle) at++;
      const start = at;
      let depth = 0;
      for (; at < limit; at++) {
        const char = content[at]!;
        if (char === "\\") {
          at++;
          continue;
        }
        if (
          angle
            ? char === ">"
            : (char === ")" && depth === 0) || /\s/.test(char)
        )
          break;
        if (!angle && char === "(") depth++;
        if (!angle && char === ")") depth--;
      }
      return at > start
        ? { raw: content.slice(start, at), start, end: at }
        : undefined;
    };
    const use = (item?: Destination) => {
      if (!item || !same(item.raw)) return false;
      sourceStart = item.start;
      sourcePath = item.raw;
      return true;
    };
    if (startLine) {
      const start = offsets[startLine - 1] ?? 0;
      const end = offsets[position!.end.line] ?? content.length;
      // Directive arguments can contain spaces; ordinary Markdown destinations
      // obey parentheses/angle-bracket escaping instead.
      if (
        figure?.args &&
        same(figure.args) &&
        figure.position?.start.line === startLine
      ) {
        const lineEnd = offsets[startLine] ?? content.length;
        const brace = content.indexOf("}", start);
        const at = content.indexOf(figure.args, brace + 1);
        if (at >= start && at + figure.args.length <= lineEnd)
          use({ raw: figure.args, start: at, end: at + figure.args.length });
      }
      if (sourceStart === undefined)
        for (
          let i = Math.max(start, cursors.get(startLine) ?? start);
          i < end;
          i++
        ) {
          if (content[i] === "\\") {
            i++;
            continue;
          }
          if (content[i] === "`") {
            const run = /^`+/.exec(content.slice(i))![0];
            const close = content.indexOf(run, i + run.length);
            if (close >= 0 && close < end) {
              i = close + run.length - 1;
              continue;
            }
          }
          if (
            content[i] === "]" &&
            content[i + 1] === "(" &&
            use(destination(i + 2, end))
          )
            break;
        }
      if (sourceStart !== undefined)
        cursors.set(startLine, sourceStart + sourcePath.length);
    }
    if (sourceStart === undefined) {
      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (codeLines.has(i + 1)) continue;
        const definition = /^\s{0,3}\[[^\]]+\]:\s*/.exec(lines[i]!);
        if (!definition) continue;
        if (
          use(
            destination(
              offsets[i]! + definition[0].length,
              offsets[i + 2] ?? content.length,
            ),
          )
        )
          break;
      }
    }
    assets.push({
      sourcePath,
      image: node.type === "image",
      sourceStart,
      sourceEnd:
        sourceStart === undefined ? undefined : sourceStart + sourcePath.length,
      position,
      alt: node.alt,
      label:
        typeof figure?.options?.label === "string"
          ? figure.options.label
          : undefined,
      captionText: figure?.value,
    });
  });
  return assets;
}

/** Full synchronous browser/server analysis, including server-side KaTeX. */
export function analyzeMyst(content: string, documentId?: string) {
  const parsed = parseMystSource(content, documentId);
  const { tree, file, diagnostics, add } = parsed;
  for (const asset of parsed.assets) {
    if (/^(?:https?:|mailto:|tel:|#|\/\/)/i.test(asset.sourcePath)) continue;
    if (!(
      asset.image ||
      asset.viewerRef ||
      /^(?:\.\/|\/)?assets\//.test(asset.sourcePath) ||
      /\.pdf(?:[?#]|$)/i.test(asset.sourcePath)
    ))
      continue;
    if (
      MANAGED_ASSET_PATH_PATTERN.test(asset.sourcePath) ||
      CANONICAL_ASSET_PATH_PATTERN.test(asset.sourcePath)
    )
      continue;
    add(
      "ASSET_REFERENCE_UNMANAGED",
      "error",
      "Local assets must use a managed sourcePath. Upload the referenced file and use the returned path.",
      { type: "image", position: asset.position },
    );
  }
  const state = new ReferenceState("", { vfile: file });
  try {
    unified()
      .use(basicTransformationsPlugin, {})
      .runSync(tree as never, file);
    const mathLabels = new Set<string>();
    walk(tree, (node) => {
      if (node.type !== "math" || !node.label) return;
      const key = normalizeLabel(node.label)?.identifier ?? node.label;
      if (mathLabels.has(key))
        add(
          "MYST_DUPLICATE_LABEL",
          "error",
          `Duplicate explicit label '${node.label}'. Give each equation a unique label.`,
          node,
        );
      mathLabels.add(key);
    });
    const used = new Set<string>();
    walk(tree, (node) => {
      if (node.identifier && !node.implicit && node.type !== "crossReference")
        used.add(node.identifier);
    });
    walk(tree, (node) => {
      if (node.type !== "heading" || !node.implicit || !node.identifier) return;
      const base = node.identifier;
      let id = base,
        index = 1;
      while (used.has(id)) id = `${base}-${index++}`;
      used.add(id);
      node.identifier = id;
      node.html_id = id;
    });
    unified()
      .use(mathPlugin, { macros: {} })
      .use(glossaryPlugin)
      .use(indexIdentifierPlugin)
      .use(footnotesPlugin)
      .use(enumerateTargetsPlugin, { state })
      .use(linksPlugin, { transformers: [] })
      .use(resolveReferencesPlugin, { state })
      .use(keysPlugin)
      .runSync(tree as never, file);
    walk(tree, (node) => {
      if ((node.type === "math" || node.type === "inlineMath") && node.error)
        add(
          "MYST_MATH_INVALID",
          "error",
          "Math cannot render. Correct the TeX expression using supported KaTeX syntax.",
          node,
        );
    });
  } catch (error) {
    add(
      "MYST_PARSE_INVALID",
      "error",
      `MyST analysis failed: ${error instanceof Error ? error.message : String(error)}. Correct the source.`,
    );
  }
  for (const message of file.messages) {
    const ruleId = message.ruleId ?? undefined;
    // Explicit application policy; upstream fatal is deliberately not used.
    if (
      ["directive-known", "role-known"].includes(ruleId ?? "") &&
      diagnostics.some(
        (item) =>
          item.code === "MYST_UNSUPPORTED_FEATURE" &&
          item.range?.start.line === message.position?.start.line,
      )
    )
      continue;
    // Implicit heading links are explicitly supported by this profile.
    if (ruleId === "reference-target-explicit") continue;
    const policy: Record<string, [string, "error" | "warning"]> = {
      "directive-known": ["MYST_UNSUPPORTED_FEATURE", "error"],
      "role-known": ["MYST_UNSUPPORTED_FEATURE", "error"],
      "directive-argument-correct": ["MYST_CONSTRUCT_INVALID", "error"],
      "directive-body-correct": ["MYST_CONSTRUCT_INVALID", "error"],
      "role-body-correct": ["MYST_CONSTRUCT_INVALID", "error"],
      "directive-options-correct": ["MYST_OPTION_INVALID", "warning"],
      "role-options-correct": ["MYST_OPTION_INVALID", "warning"],
      "reference-target-resolves": ["MYST_REFERENCE_UNRESOLVED", "error"],
      "footnote-references-definition": ["MYST_REFERENCE_UNRESOLVED", "error"],
      "identifier-is-unique": ["MYST_DUPLICATE_LABEL", "error"],
      "math-renders": ["MYST_MATH_MESSAGE", "warning"],
    };
    const [code, severity] = policy[ruleId ?? ""] ?? [
      "MYST_WARNING",
      "warning",
    ];
    const range = message.position?.start.line
      ? {
          start: {
            line: message.position.start.line,
            column: message.position.start.column ?? 1,
          },
          end: {
            line: message.position.end.line ?? message.position.start.line,
            column: message.position.end.column ?? 1,
          },
        }
      : undefined;
    diagnostics.push({
      code,
      severity,
      message: message.reason,
      documentId,
      ruleId,
      range,
    });
  }
  const targets: string[] = [];
  walk(tree, (node) => {
    if (node.identifier && node.type !== "crossReference")
      targets.push(node.identifier);
  });
  return {
    supportProfile: SUPPORT_PROFILE,
    tree: tree as unknown as GenericParent,
    title: parsed.title,
    assets: parsed.assets,
    targets: [...new Set(targets)],
    diagnostics,
    publishable: !diagnostics.some((item) => item.severity === "error"),
  };
}

export function assertPublishable(content: string, documentId?: string) {
  const analysis = analyzeMyst(content, documentId);
  if (!analysis.publishable)
    throw Object.assign(
      new Error("Correct the MyST errors before submitting or publishing."),
      {
        code: "MYST_VALIDATION_FAILED",
        statusCode: 400,
        diagnostics: analysis.diagnostics,
        supportProfile: SUPPORT_PROFILE,
      },
    );
  return analysis;
}
