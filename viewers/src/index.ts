import {
  generatedCatalog,
  validators,
  optionsValidators,
} from "./generated.js";
export type ViewerStatus = "active" | "deprecated" | "disabled";
export type ViewerOptionSchema = {
  type?: string;
  enum?: (string | number | boolean | null)[];
  default?: unknown;
  description?: string;
  minimum?: number;
  maximum?: number;
  [key: string]: unknown;
};
export type PreparedViewerData = Record<string, unknown>;
export type ViewerContext = {
  dark: boolean;
  /** Register only surfaces that consume wheel gestures or scroll internally. */
  registerWheelSurface(
    element: Element,
    behavior: "consume" | "scroll",
  ): () => void;
  /** Focus the library's local keyboard handler when the reader activates it. */
  registerKeyboardTarget(element: HTMLElement): () => void;
};
export type ViewerAdapter = {
  mount(
    el: HTMLElement,
    data: PreparedViewerData,
    context: ViewerContext,
    onError: (error: unknown) => void,
  ): () => void;
};
export type ViewerRelease = {
  id: number;
  status: ViewerStatus;
  reason?: string;
  replacement?: string;
  distribution: string;
  adapter: string;
  validator: string;
  buildIdentity: string;
  bundle: string;
  bundleSha256: string;
  upstream: {
    url: string;
    version: string;
    artifactUrl: string;
    integrity: string;
    license: string;
    checksums: string;
    patches: string[];
  };
  inputs: Record<
    string,
    {
      required: boolean;
      cardinality: 1;
      formats: string[];
      description: string;
      maxBytes: number;
    }
  >;
  optionsSchema: {
    type: string;
    properties: Record<string, ViewerOptionSchema>;
    additionalProperties: boolean;
  };
  limits: Record<string, number>;
  examples: string[];
  documentation: {
    title: string;
    purpose: string;
    requiredForAuthoring: boolean;
    path?: string;
    url?: string;
    content?: string;
  }[];
};
export type Viewer = {
  id: string;
  title: string;
  description: string;
  intendedUses: string[];
  recommended: number | null;
  releases: ViewerRelease[];
};
export type Catalog = {
  schemaVersion: number;
  revision: string;
  viewers: Viewer[];
};
export const viewerCatalog = generatedCatalog as unknown as Catalog;
export type ViewerBinding = {
  ref: string;
  inputs: Record<string, string>;
  options: Record<string, unknown>;
};
export type BindingIssue = {
  code: string;
  severity: "error" | "warning";
  message: string;
};
export function getViewer(ref: string, catalog = viewerCatalog) {
  const match = /^([a-z][a-z0-9-]*)@([1-9][0-9]*)$/.exec(ref);
  if (!match) return undefined;
  const viewer = catalog.viewers.find((v) => v.id === match[1]);
  const release = viewer?.releases.find((r) => r.id === Number(match[2]));
  return viewer && release ? { viewer, release } : undefined;
}
export function listViewers(
  filters: { format?: string; query?: string; status?: ViewerStatus[] } = {},
  catalog = viewerCatalog,
) {
  return catalog.viewers.flatMap((viewer) =>
    viewer.releases
      .filter(
        (release) =>
          (filters.status ?? ["active"]).includes(release.status) &&
          (!filters.format ||
            Object.values(release.inputs).some((input) =>
              input.formats.includes(
                filters.format!.replace(/^\./, "").toLowerCase(),
              ),
            )) &&
          (!filters.query ||
            `${viewer.title} ${viewer.description} ${viewer.intendedUses.join(" ")}`
              .toLowerCase()
              .includes(filters.query.toLowerCase())),
      )
      .map((release) => ({
        viewer: viewer.id,
        title: viewer.title,
        description: viewer.description,
        installation: release.id,
        ref: `${viewer.id}@${release.id}`,
        recommended: viewer.recommended === release.id,
        status: release.status,
        reason: release.reason,
        replacement: release.replacement,
        inputs: release.inputs,
      })),
  );
}
export function validateBinding(
  ref: string,
  body: unknown,
  catalog = viewerCatalog,
): { binding: ViewerBinding; issues: BindingIssue[] } {
  const issues: BindingIssue[] = [];
  const error = (message: string, code = "VIEWER_BINDING_INVALID") =>
    issues.push({ code, severity: "error", message });
  const object = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === "object" && !Array.isArray(value);
  const data = object(body) ? body : {};
  if (
    !object(body) ||
    Object.keys(data).some((key) => !["inputs", "options"].includes(key))
  )
    error("Viewer body must be an object containing only inputs and options.");
  const inputs: Record<string, string> = Object.create(null);
  if (!object(data.inputs))
    error("Viewer inputs must be an object of named asset paths.");
  else
    for (const [role, value] of Object.entries(data.inputs)) {
      if (
        typeof value !== "string" ||
        !value.trim() ||
        /^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(value) ||
        value.split("/").includes("..")
      )
        error(`Input '${role}' must reference an uploaded local asset.`);
      else inputs[role] = value;
    }
  const options = object(data.options ?? {})
    ? { ...((data.options as Record<string, unknown>) ?? {}) }
    : {};
  if (!object(data.options ?? {})) error("Viewer options must be an object.");
  const installed = getViewer(ref, catalog);
  if (!installed)
    error(
      `Unknown viewer '${ref}'. Use viewers_list and viewer_describe to find an exact installed release.`,
      "VIEWER_NOT_FOUND",
    );
  else {
    const { release } = installed;
    if (release.status !== "active")
      issues.push({
        code:
          release.status === "disabled"
            ? "VIEWER_DISABLED"
            : "VIEWER_DEPRECATED",
        severity: release.status === "disabled" ? "error" : "warning",
        message: `${ref}: ${release.reason ?? release.status}${release.replacement ? ` Use ${release.replacement} for new bindings.` : ""}`,
      });
    for (const [role, spec] of Object.entries(release.inputs)) {
      if (spec.required && !inputs[role])
        error(`Required viewer input '${role}' is missing.`);
      if (inputs[role]) {
        const extension = inputs[role].split(".").at(-1)?.toLowerCase();
        if (!spec.formats.includes(extension ?? ""))
          error(`Input '${role}' requires ${spec.formats.join(", ")} format.`);
      }
    }
    for (const role of Object.keys(inputs))
      if (!Object.hasOwn(release.inputs, role))
        error(`Unknown viewer input '${role}'.`);
    const check = (
      optionsValidators as Record<string, (value: unknown) => boolean>
    )[ref];
    if (!check || !check(options))
      error(
        "Invalid viewer settings. Read viewer_describe for allowed properties, types, and values.",
        "VIEWER_OPTIONS_INVALID",
      );
    for (const [key, schema] of Object.entries(
      release.optionsSchema.properties,
    ))
      if (options[key] === undefined && schema.default !== undefined)
        options[key] = schema.default;
  }
  return { binding: { ref, inputs, options }, issues };
}
export function validateViewerInputs(
  binding: ViewerBinding,
  inputs: Record<string, string>,
) {
  const validate = (
    validators as Record<
      string,
      (
        inputs: Record<string, string>,
        options: Record<string, unknown>,
      ) => PreparedViewerData
    >
  )[binding.ref];
  if (!validate)
    throw new Error(`No approved input validator for ${binding.ref}`);
  const checked = validateBinding(binding.ref, {
    inputs: binding.inputs,
    options: binding.options,
  });
  const error = checked.issues.find((issue) => issue.severity === "error");
  if (error) throw new Error(error.message);
  return validate(inputs, checked.binding.options);
}
export function viewerSnippet(
  ref: string,
  inputs: Record<string, string>,
  options: Record<string, unknown> = {},
  alt = "Describe this sequence.",
) {
  return `:::{viewer} ${ref}\n:alt: ${alt.replace(/[\r\n]/g, " ")}\n:height: 420\n\n${JSON.stringify({ inputs, options }, null, 2)}\n:::`;
}
