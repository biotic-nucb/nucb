import * as React from "react";
import { InputRefFunc } from "../SelectionHandler";
import { NameRange } from "../elements";
import { FindXAndWidthElementType } from "./SeqBlock";
/**
 * Render rectangles around highlighted ranges.
 */
export declare const Highlights: (props: {
    compYDiff: number;
    findXAndWidth: FindXAndWidthElementType;
    firstBase: number;
    highlights: NameRange[];
    indexYDiff: number;
    inputRef: InputRefFunc;
    lastBase: number;
    lineHeight: number;
    listenerOnly: boolean;
    seqBlockRef: unknown;
}) => React.JSX.Element;
