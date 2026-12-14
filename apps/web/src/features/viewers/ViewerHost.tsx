import { useEffect, useId, useRef, useState } from "react";
import {
  getViewer,
  viewerCatalog,
  validateViewerInputs,
  validateBinding,
  type ViewerBinding,
  type ViewerAdapter,
} from "@nucb/viewers";
import { apiUrl } from "../../lib/api.js";
import { useViewerInteraction } from "./useViewerInteraction.js";
export type ViewerNode = {
  binding: ViewerBinding;
  alt: string;
  height: number;
  caption?: string;
  identifier?: string;
};
export function ViewerHost({
  node,
  resolve,
  dark,
}: {
  node: ViewerNode;
  resolve(path: string): string | undefined;
  dark: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState("Loading viewer…");
  const interaction = useViewerInteraction(host, !status);
  const { registerWheelSurface, registerKeyboardTarget } = interaction;
  const canvasId = useId();
  const instructionsId = useId();
  const bindingKey = JSON.stringify(node.binding);
  useEffect(() => {
    const binding = JSON.parse(bindingKey) as ViewerBinding;
    let alive = true;
    let cleanup: (() => void) | undefined;
    const controller = new AbortController();
    setStatus("Loading viewer…");
    void (async () => {
      const invalid = validateBinding(binding.ref, {
        inputs: binding.inputs,
        options: binding.options,
      }).issues.find((issue) => issue.severity === "error");
      if (invalid) throw new Error(invalid.message);
      const installed = getViewer(binding.ref);
      if (!installed) throw new Error(`Unknown viewer ${binding.ref}.`);
      if (installed.release.status === "disabled")
        throw new Error(installed.release.reason ?? "This viewer is disabled.");
      const response = await fetch(apiUrl("/viewers/catalog"), {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Viewer directory is unavailable.");
      const catalog = await response.json();
      const current = getViewer(binding.ref, catalog);
      if (current?.release.status === "disabled")
        throw new Error(current.release.reason ?? "This viewer is disabled.");
      if (catalog.revision !== viewerCatalog.revision)
        throw new Error("Viewer installation changed. Reload this page.");
      const inputs: Record<string, string> = {};
      for (const [role, path] of Object.entries(binding.inputs)) {
        const url = resolve(path);
        if (!url)
          throw new Error("Upload this input and use its managed sourcePath.");
        const response = await fetch(url, {
          credentials: "include",
          signal: controller.signal,
        });
        if (!response.ok)
          throw new Error("Viewer input is unavailable or inaccessible.");
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength > installed.release.inputs[role].maxBytes)
          throw new Error(`Input '${role}' is too large.`);
        inputs[role] = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      }
      const data = validateViewerInputs(binding, inputs);
      // Vite adds ?import to relative dynamic imports, routing public bundles
      // through its source transformer. An absolute URL preserves native loading.
      const url = new URL(
        `${import.meta.env.BASE_URL}viewer-bundles/${installed.release.bundle}`,
        window.location.origin,
      ).href;
      const adapter = (await import(/* @vite-ignore */ url)) as ViewerAdapter;
      if (!alive || !host.current) return;
      cleanup = adapter.mount(
        host.current,
        data,
        { dark, registerWheelSurface, registerKeyboardTarget },
        (error) => {
          if (alive)
            setStatus(
              `Viewer could not render: ${error instanceof Error ? error.message : "unknown error"}`,
            );
        },
      );
      setStatus("");
    })().catch((error) => {
      if (alive && error.name !== "AbortError") setStatus(error.message);
    });
    return () => {
      alive = false;
      controller.abort();
      cleanup?.();
    };
  }, [bindingKey, resolve, dark, registerWheelSurface, registerKeyboardTarget]);
  const installed = getViewer(node.binding.ref);
  return (
    <figure id={node.identifier} className="installed-viewer">
      <p className="viewer-description">{node.alt}</p>
      {installed?.release.status === "deprecated" && (
        <p role="status">Deprecated viewer: {installed.release.reason}</p>
      )}
      {status && <p role="status">{status}</p>}
      <div
        ref={interaction.boundary}
        className="viewer-interaction"
        data-active={interaction.active}
        hidden={!!status}
      >
        <span id={instructionsId} className="sr-only">
          {interaction.active
            ? "Viewer active. Press Escape or click outside to return to the document."
            : `${node.alt} Activate to select, rotate, zoom, or scroll within this viewer.`}
        </span>
        <div className="viewer-surface">
          <div
            id={canvasId}
            ref={host}
            role="group"
            aria-label={node.alt}
            aria-describedby={instructionsId}
            className="viewer-canvas"
            tabIndex={interaction.active ? 0 : -1}
            inert={!interaction.active}
            style={{ height: node.height, width: "100%", overflow: "hidden" }}
          />
          <button
            ref={interaction.activation}
            type="button"
            className="viewer-activation"
            aria-controls={canvasId}
            aria-describedby={instructionsId}
            hidden={interaction.active}
            onClick={interaction.activate}
          >
            <span>Click to interact</span>
          </button>
        </div>
      </div>
      {node.caption && <figcaption>{node.caption}</figcaption>}
      <div className="viewer-downloads">
        {Object.entries(node.binding.inputs).map(([role, path]) => {
          const url = resolve(path);
          return url ? (
            <a key={role} href={url} download={path.split("/").at(-1)}>
              Download {role}
            </a>
          ) : (
            <span key={role}>Input {role} needs upload</span>
          );
        })}
      </div>
    </figure>
  );
}
