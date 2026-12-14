import { describe, expect, it } from "vitest";
import {
  claudeCliSetupFor,
  manualAgentSetupFor,
  mcpServiceName,
  suggestedPromptFor,
} from "./AgentSetupInstructions.js";

describe("NucleusB suggested prompts", () => {
  it("creates Claude Code CLI commands for the current environment", () => {
    expect(claudeCliSetupFor("https://nucb-staging.example/mcp")).toBe(
      "claude mcp remove nucb_stag\nclaude mcp add --transport http nucb_stag https://nucb-staging.example/mcp\nclaude mcp login nucb_stag",
    );
  });

  it.each([
    ["http://localhost:3000/mcp", "nucb_dev"],
    ["http://127.0.0.1:3000/mcp", "nucb_dev"],
    ["https://nucb-staging.example/mcp", "nucb_stag"],
    ["https://nucb.example/mcp", "nucb"],
  ])("uses %s as %s", (mcpUrl, expectedService) => {
    expect(mcpServiceName(mcpUrl)).toBe(expectedService);
  });

  it("leaves a literal placeholder for the user's instructions", () => {
    expect(
      suggestedPromptFor("draft_Q7KJ6PM6UR", "http://localhost:3000/mcp"),
    ).toBe(
      "Start NucleusB Draft using MCP service nucb_dev for draft_Q7KJ6PM6UR. Please read the shared authoring guidelines and associated style guide, then [YOUR INSTRUCTIONS HERE]",
    );
  });

  it.each([
    [
      "http://localhost:3000/mcp",
      {
        serviceName: "nucb_dev",
        chatGptUrl: "http://localhost:3000/mcp",
        claudeUrl: "http://localhost:3000/mcp",
      },
    ],
    [
      "https://nucb-staging.example/preview/mcp",
      {
        serviceName: "nucb_stag",
        chatGptUrl: "https://nucb-staging.example/preview/mcp",
        claudeUrl: "https://nucb-staging.example/preview/mcp",
      },
    ],
    [
      "https://nucb.example/mcp",
      {
        serviceName: "nucb",
        chatGptUrl: "https://nucb.example/mcp",
        claudeUrl: "https://nucb.example/mcp",
      },
    ],
  ])("shows manual setup values for %s", (endpoint, expected) => {
    expect(manualAgentSetupFor(endpoint)).toEqual(expected);
  });
});
