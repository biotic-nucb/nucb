import { describe, expect, it } from "vitest";
import { draftIdentityWhere } from "./service.js";

describe("editorial draft identity lookup", () => {
  it("queries the opaque draft ID through the primary-key column", () => {
    expect(draftIdentityWhere("draft_T8VQN2S4WY")).toEqual({
      id: "draft_T8VQN2S4WY",
    });
  });
});
