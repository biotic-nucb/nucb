import { describe, expect, it } from "vitest";
import { hashPassword, validatePassword, verifyPassword } from "./password.js";

describe("password security", () => {
  it("stores a salted scrypt hash and verifies only the original password", async () => {
    const first = await hashPassword("correct horse battery staple");
    const second = await hashPassword("correct horse battery staple");
    expect(first).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(first).not.toBe(second);
    await expect(
      verifyPassword("correct horse battery staple", first),
    ).resolves.toBe(true);
    await expect(verifyPassword("not the password", first)).resolves.toBe(
      false,
    );
  });

  it("rejects passwords outside the supported length bounds", () => {
    expect(() => validatePassword("too short")).toThrow("12 characters");
    expect(() => validatePassword("x".repeat(129))).toThrow("128 characters");
  });
});
