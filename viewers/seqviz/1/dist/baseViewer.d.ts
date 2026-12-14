import * as React from "react";
import { SeqVizProps } from "./SeqViz";
/**
 * The base Viewer created by `createBaseViewer`. Shared by the node and browser
 * entrypoints. Intentionally imports only `react` and `react-dom/client` so it
 * is safe to bundle for the browser (no `react-dom/server` dependency).
 */
export interface BaseViewer {
    /** The current React element (used by the node entry for SSR). */
    readonly element: React.ReactElement;
    /** Render the Viewer to the element passed. */
    render: () => React.ReactElement;
    /** Update the viewer with new settings. Re-renders if render was already called. */
    setState: (state: SeqVizProps) => React.ReactElement;
}
/**
 * Create a Viewer bound to a DOM element. Returns `render`, `setState` and a live
 * `element` getter. The node entrypoint layers `renderToString` on top of this via
 * `element`; the browser entrypoint exposes only `render` and `setState`.
 */
declare const createBaseViewer: (element: (string | HTMLElement) | undefined, options: SeqVizProps) => BaseViewer | undefined;
export default createBaseViewer;
