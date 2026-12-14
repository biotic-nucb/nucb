import type { DirectiveSpec } from "myst-common";
import {
  validateBinding,
  type ViewerBinding,
  type BindingIssue,
} from "@nucb/viewers";
import type { SourceNode } from "./index.js";
export function viewerDirective(
  report: (issue: BindingIssue, node: SourceNode) => void,
): DirectiveSpec {
  return {
    name: "viewer",
    arg: { type: String, required: true },
    options: Object.fromEntries(
      ["label", "alt", "caption", "height"].map((key) => [
        key,
        { type: String },
      ]),
    ),
    body: { type: String, required: true },
    run(data) {
      const source = data.node as SourceNode;
      let body: unknown;
      try {
        viewerInputSpans(String(data.body));
        body = JSON.parse(String(data.body));
      } catch {
        report(
          {
            code: "VIEWER_JSON_INVALID",
            severity: "error",
            message: "Viewer body must contain valid JSON.",
          },
          source,
        );
      }
      const result = validateBinding(String(data.arg), body);
      for (const issue of result.issues) report(issue, source);
      const alt = String(data.options?.alt ?? "").trim();
      const height =
        data.options?.height === undefined ? 420 : Number(data.options.height);
      if (!alt)
        report(
          {
            code: "VIEWER_ALT_REQUIRED",
            severity: "error",
            message: "Provide an accessible :alt: description for the viewer.",
          },
          source,
        );
      if (!Number.isInteger(height) || height < 200 || height > 1200)
        report(
          {
            code: "VIEWER_HEIGHT_INVALID",
            severity: "error",
            message:
              "Viewer height must be an integer from 200 to 1200 pixels.",
          },
          source,
        );
      const label =
        typeof data.options?.label === "string"
          ? data.options.label
          : undefined;
      return [
        {
          type: "viewer",
          binding: result.binding,
          value: String(data.body ?? ""),
          bodyStartLine: source.children?.find(
            (child) => child.type === "mystDirectiveBody",
          )?.position?.start.line,
          alt,
          height:
            Number.isInteger(height) && height >= 200 && height <= 1200
              ? height
              : 420,
          caption: data.options?.caption,
          label,
          identifier: label,
          position: source.position,
        },
      ];
    },
  };
}
export function collectViewerBindings(
  tree: SourceNode,
): { binding: ViewerBinding; node: SourceNode }[] {
  const found: { binding: ViewerBinding; node: SourceNode }[] = [];
  function walk(node: SourceNode) {
    if (node.type === "viewer" && node.binding)
      found.push({ binding: node.binding, node });
    for (const child of node.children ?? []) walk(child);
  }
  walk(tree);
  return found;
}
/** Parse validated JSON tokens, retaining exact source spans for input values. */
export function viewerInputSpans(body: string) {
  JSON.parse(body);
  let at = 0;
  const spans: { role: string; value: string; start: number; end: number }[] =
    [];
  const space = () => {
    while (/\s/.test(body[at] ?? "") && at < body.length) at++;
  };
  const string = () => {
    const start = at++;
    while (at < body.length) {
      const c = body[at++];
      if (c === "\\") at++;
      else if (c === '"') break;
    }
    return {
      value: JSON.parse(body.slice(start, at)) as string,
      start: start + 1,
      end: at - 1,
    };
  };
  function value(path: string[]) {
    if (path.length > 32) throw new Error("Viewer JSON nesting limit exceeded");
    space();
    if (body[at] === "{") {
      at++;
      space();
      const keys = new Set<string>();
      while (body[at] !== "}") {
        const key = string().value;
        if (keys.has(key)) throw new Error("Duplicate JSON property");
        keys.add(key);
        space();
        at++;
        value([...path, key]);
        space();
        if (body[at] !== ",") break;
        at++;
        space();
      }
      at++;
    } else if (body[at] === "[") {
      at++;
      space();
      let i = 0;
      while (body[at] !== "]") {
        value([...path, String(i++)]);
        space();
        if (body[at] !== ",") break;
        at++;
      }
      at++;
    } else if (body[at] === '"') {
      const token = string();
      if (path.length === 2 && path[0] === "inputs")
        spans.push({ role: path[1]!, ...token });
    } else {
      while (at < body.length && !/[\s,}\]]/.test(body[at]!)) at++;
    }
  }
  value([]);
  return spans;
}
