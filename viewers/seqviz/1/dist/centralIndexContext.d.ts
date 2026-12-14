import * as React from "react";
/** The "central index" is used to scroll the linear or circular viewer when you click on an annotation */
declare const CentralIndexContext: React.Context<{
    circular: number;
    linear: number;
    /** Incremented each time an explicit scroll-to-linear is requested, even if the position hasn't changed */
    linearScrollToken: number;
    setCentralIndex: (_: "LINEAR" | "CIRCULAR", __: number) => void;
}>;
export default CentralIndexContext;
