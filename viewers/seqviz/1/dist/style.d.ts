import type * as CSS from "csstype";
declare module "csstype" {
    interface Properties {
        [index: `--theme-${string}`]: any;
        [index: `--${string}`]: any;
        [index: string]: any;
        "--theme-color"?: "black" | "white";
        WebkitRocketLauncher?: string;
    }
}
export declare const svgText: CSS.Properties;
export declare const search: CSS.Properties;
export declare const highlight: CSS.Properties;
export declare const selection: CSS.Properties;
export declare const selectionEdge: CSS.Properties;
export declare const cutSite: CSS.Properties;
export declare const cutSiteHighlight: CSS.Properties;
export declare const indexLine: CSS.Properties;
export declare const indexTick: CSS.Properties;
export declare const indexTickLabel: CSS.Properties;
export declare const annotation: CSS.Properties;
export declare const annotationLabel: CSS.Properties;
export declare const translationHandle: CSS.Properties;
export declare const translationHandleLabel: CSS.Properties;
export declare const translationAminoAcidLabel: CSS.Properties;
export declare const viewerCircular: CSS.Properties;
export declare const circularLabel: CSS.Properties;
export declare const circularLabelHover: CSS.Properties;
export declare const circularLabelLine: CSS.Properties;
export declare const linearScroller: CSS.Properties;
export declare const seqBlock: CSS.Properties;
