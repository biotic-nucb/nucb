import { describe, expect, it } from "vitest";
import { formatRelativeTime } from "./time.js";

const now = new Date("2026-08-28T20:00:00Z");

describe("formatRelativeTime", () => {
  it.each([
    ["2026-08-28T19:59:45Z", "15 sec ago"],
    ["2026-08-28T19:55:00Z", "5 min ago"],
    ["2026-08-28T18:00:00Z", "2 hr ago"],
    ["2026-08-25T20:00:00Z", "3 d ago"],
    ["2026-08-07T20:00:00Z", "3 wk ago"],
    ["2026-06-28T20:00:00Z", "2 mo ago"],
    ["2024-08-28T20:00:00Z", "2 yr ago"],
  ])("formats %s as %s", (value, expected) => {
    expect(formatRelativeTime(value, now)).toBe(expected);
  });

  it("uses now for a current or future date", () => {
    expect(formatRelativeTime("2026-08-28T20:00:00Z", now)).toBe("now");
    expect(formatRelativeTime("2026-08-28T20:01:00Z", now)).toBe("now");
  });
});
