import { describe, expect, it } from "vitest";
import { titleForReconstructedContent } from "./routes.js";

describe("reconstructed document titles", () => {
  it("uses the stored display title only for legacy revisions without a level-one heading", () => {
    expect(titleForReconstructedContent("legacy source", "Legacy title")).toBe(
      "Legacy title",
    );
    expect(
      titleForReconstructedContent("# Source title\n\nbody", "Legacy title"),
    ).toBe("Source title");
  });
});
