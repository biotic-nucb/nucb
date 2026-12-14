import { afterEach, vi } from "vitest";

// Keep browser state and global mocks isolated between UI/client tests.
afterEach(() => {
  if (typeof window !== "undefined") {
    window.localStorage.clear();
    window.sessionStorage.clear();
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
