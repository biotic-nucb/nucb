import {
  viewerCatalog,
  getViewer,
  listViewers,
  validateViewerInputs,
} from "@nucb/viewers";
import {
  parseMystSource,
  collectViewerBindings,
  SUPPORT_PROFILE,
} from "@nucb/myst";
import { fail } from "../../auth/principal.js";
const origin = () =>
  (
    process.env.API_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 3000}`
  ).replace(/\/$/, "");
export function viewerDiscovery() {
  return {
    url: `${origin()}/api/v1/viewers`,
    revision: viewerCatalog.revision,
  };
}
export function describeViewer(viewer: string, installation: number) {
  const found = getViewer(`${viewer}@${installation}`);
  if (!found)
    throw fail(
      "VIEWER_NOT_FOUND",
      "Unknown installed viewer. Use viewers_list to discover exact release IDs.",
      404,
    );
  const base = `${origin()}/api/v1/viewers/${viewer}/${installation}`;
  return {
    revision: viewerCatalog.revision,
    viewer: found.viewer.id,
    title: found.viewer.title,
    description: found.viewer.description,
    intendedUses: found.viewer.intendedUses,
    recommended: found.viewer.recommended === installation,
    ...found.release,
    documentation: found.release.documentation.map((doc) => ({
      title: doc.title,
      purpose: doc.purpose,
      requiredForAuthoring: doc.requiredForAuthoring,
      url: doc.path ? `${base}/guide` : doc.url,
      contentUrl: doc.path ? `${base}/guide.md` : doc.url,
    })),
  };
}
export function viewerDirectory(
  filters: Parameters<typeof listViewers>[0] = {},
) {
  return {
    revision: viewerCatalog.revision,
    items: listViewers(filters).map((item) => ({
      ...item,
      detailUrl: `${origin()}/api/v1/viewers/${item.viewer}/${item.installation}`,
      documentation: describeViewer(item.viewer, item.installation)
        .documentation,
    })),
  };
}
export async function validateContentViewers(
  content: string,
  load: (path: string) => Promise<Uint8Array>,
  documentId?: string,
) {
  for (const { binding, node } of collectViewerBindings(
    parseMystSource(content).tree,
  )) {
    const installed = getViewer(binding.ref);
    if (!installed || installed.release.status === "disabled") continue; // Shared publication validation reports these.
    try {
      const inputs: Record<string, string> = {};
      for (const [role, path] of Object.entries(binding.inputs)) {
        const spec = installed.release.inputs[role];
        if (!spec) throw new Error(`Unknown input '${role}'.`);
        const bytes = await load(path);
        if (bytes.byteLength > spec.maxBytes)
          throw new Error(`Input '${role}' exceeds ${spec.maxBytes} bytes.`);
        inputs[role] = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      }
      validateViewerInputs(binding, inputs);
    } catch (raw) {
      const message = `${binding.ref}: ${raw instanceof Error ? raw.message : "Unable to read viewer inputs."}`;
      throw fail("VIEWER_INPUT_INVALID", message, 400, {
        supportProfile: SUPPORT_PROFILE,
        diagnostics: [
          {
            code: "VIEWER_INPUT_INVALID",
            severity: "error",
            message,
            documentId,
            range: node.position,
          },
        ],
      });
    }
  }
}
