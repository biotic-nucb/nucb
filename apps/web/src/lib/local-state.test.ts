import { describe, expect, it } from "vitest";
import {
  LOCAL_STATE_STORAGE_KEY,
  readLocalState,
  setLocalState,
} from "./local-state.js";

describe("local state", () => {
  it("uses the current schema defaults when no state has been saved", () => {
    expect(readLocalState()).toEqual({ version: 1 });
  });

  it.each(["protocol", "component_summary", "definition"] as const)(
    "persists the %s document section",
    (activeSection) => {
      setLocalState("documentLibrary", { activeSection });

      expect(readLocalState()).toEqual({
        version: 1,
        documentLibrary: { activeSection },
      });
    },
  );

  it.each([
    "not-json",
    JSON.stringify({ version: 1, documentLibrary: { activeSection: "essay" } }),
    JSON.stringify({ version: 2, documentLibrary: { activeSection: "guide" } }),
    JSON.stringify({ version: 1, appearance: { darkMode: "true" } }),
    JSON.stringify({
      version: 1,
      aiAgentWorkflow: {
        mcpExpanded: "false",
        mcpSetupExpanded: true,
        manualExpanded: true,
      },
    }),
  ])("ignores invalid or incompatible saved state", (savedState) => {
    window.localStorage.setItem(LOCAL_STATE_STORAGE_KEY, savedState);

    expect(readLocalState()).toEqual({ version: 1 });
  });

  it("preserves document collection and independent AI workflow choices", () => {
    setLocalState("documentLibrary", { activeSection: "protocol" });
    setLocalState("aiAgentWorkflow", {
      mcpExpanded: false,
      manualExpanded: true,
    });
    setLocalState("documentLibrary", { activeSection: "definition" });

    expect(readLocalState()).toEqual({
      version: 1,
      documentLibrary: { activeSection: "definition" },
      aiAgentWorkflow: {
        mcpExpanded: false,
        manualExpanded: true,
      },
    });
  });

  it("persists appearance without losing document and workflow preferences", () => {
    setLocalState("documentLibrary", { activeSection: "definition" });
    setLocalState("appearance", { darkMode: true });
    expect(readLocalState()).toEqual({
      version: 1,
      documentLibrary: { activeSection: "definition" },
      appearance: { darkMode: true },
    });
    setLocalState("appearance", { darkMode: false });
    expect(readLocalState().appearance?.darkMode).toBe(false);
  });

  it("preserves other preferences when remembering the document work sidebar", () => {
    setLocalState("appearance", { darkMode: true });
    setLocalState("documentWork", { expanded: false });
    expect(readLocalState()).toEqual({
      version: 1,
      appearance: { darkMode: true },
      documentWork: { expanded: false },
    });
    setLocalState("documentWork", { expanded: true });
    expect(readLocalState().documentWork?.expanded).toBe(true);
  });
});
