import { describe, expect, it } from "vitest";
import { interpolateScrollPosition } from "./use-myst-scroll-sync.js";

describe("source-to-preview scroll mapping", () => {
  const anchors = [
    { line: 1, top: 0 },
    { line: 5, top: 100 },
    { line: 10, top: 900 },
  ];

  it("interpolates within blocks of different rendered heights in both directions", () => {
    expect(interpolateScrollPosition(anchors, 3, "line")).toBe(50);
    expect(interpolateScrollPosition(anchors, 7.5, "line")).toBe(500);
    expect(interpolateScrollPosition(anchors, 500, "top")).toBe(7.5);
  });

  it("clamps positions outside the document", () => {
    expect(interpolateScrollPosition(anchors, -10, "line")).toBe(0);
    expect(interpolateScrollPosition(anchors, 100, "line")).toBe(900);
    expect(interpolateScrollPosition(anchors, 1000, "top")).toBe(10);
    expect(interpolateScrollPosition([], 1000, "top")).toBe(0);
  });
});
