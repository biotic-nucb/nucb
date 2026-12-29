export const DOCUMENT_LIST_SECTION_IDS = [
  "my-documents",
  "my-drafts",
  "pending-comments",
  "saved-edits",
  "all-documents",
  "watching",
  "recent",
  "component",
  "component_summary",
  "protocol",
  "definition",
  "guide",
  "document_spec",
] as const;

export const LocalStateSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  properties: {
    version: { const: 1 },
    appearance: {
      type: "object",
      properties: { darkMode: { type: "boolean" } },
      required: ["darkMode"],
      additionalProperties: false,
    },
    documentLibrary: {
      type: "object",
      properties: {
        activeSection: { enum: DOCUMENT_LIST_SECTION_IDS },
      },
      required: ["activeSection"],
      additionalProperties: false,
    },
    draftPreview: {
      type: "object",
      properties: {
        manualFileSyncExpanded: { type: "boolean" },
      },
      required: ["manualFileSyncExpanded"],
      additionalProperties: false,
    },
    documentWork: {
      type: "object",
      properties: { expanded: { type: "boolean" } },
      required: ["expanded"],
      additionalProperties: false,
    },
    aiAgentWorkflow: {
      type: "object",
      properties: {
        mcpExpanded: { type: "boolean" },
        mcpSetupExpanded: { type: "boolean" },
        manualExpanded: { type: "boolean" },
      },
      required: ["mcpExpanded"],
      additionalProperties: false,
    },
  },
  required: ["version"],
  additionalProperties: false,
} as const;

export type DocumentListSectionId = (typeof DOCUMENT_LIST_SECTION_IDS)[number];
export type LocalState = {
  version: 1;
  appearance?: { darkMode: boolean };
  documentLibrary?: {
    activeSection: DocumentListSectionId;
  };
  // Accept preferences written before file sync moved to its own page.
  draftPreview?: {
    manualFileSyncExpanded: boolean;
  };
  documentWork?: { expanded: boolean };
  aiAgentWorkflow?: {
    mcpExpanded: boolean;
    mcpSetupExpanded?: boolean;
    manualExpanded?: boolean;
  };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDocumentListSectionId(
  value: unknown,
): value is DocumentListSectionId {
  return DOCUMENT_LIST_SECTION_IDS.includes(value as DocumentListSectionId);
}

function isLocalState(value: unknown): value is LocalState {
  if (!isRecord(value)) return false;
  if (value.version !== LocalStateSchema.properties.version.const) return false;
  if (
    Object.keys(value).some(
      (key) =>
        key !== "version" &&
        key !== "appearance" &&
        key !== "documentLibrary" &&
        key !== "draftPreview" &&
        key !== "documentWork" &&
        key !== "aiAgentWorkflow",
    )
  ) {
    return false;
  }
  if (value.appearance !== undefined) {
    if (
      !isRecord(value.appearance) ||
      Object.keys(value.appearance).some((key) => key !== "darkMode") ||
      typeof value.appearance.darkMode !== "boolean"
    )
      return false;
  }
  if (value.documentLibrary !== undefined) {
    if (!isRecord(value.documentLibrary)) return false;
    if (
      Object.keys(value.documentLibrary).some(
        (key) => key !== "activeSection",
      ) ||
      !isDocumentListSectionId(value.documentLibrary.activeSection)
    ) {
      return false;
    }
  }
  if (value.draftPreview !== undefined) {
    if (!isRecord(value.draftPreview)) return false;
    if (
      Object.keys(value.draftPreview).some(
        (key) => key !== "manualFileSyncExpanded",
      ) ||
      typeof value.draftPreview.manualFileSyncExpanded !== "boolean"
    ) {
      return false;
    }
  }
  if (value.documentWork !== undefined) {
    if (
      !isRecord(value.documentWork) ||
      Object.keys(value.documentWork).some((key) => key !== "expanded") ||
      typeof value.documentWork.expanded !== "boolean"
    )
      return false;
  }
  if (value.aiAgentWorkflow !== undefined) {
    if (!isRecord(value.aiAgentWorkflow)) return false;
    const workflow = value.aiAgentWorkflow;
    if (
      Object.keys(workflow).some(
        (key) =>
          key !== "mcpExpanded" &&
          key !== "mcpSetupExpanded" &&
          key !== "manualExpanded",
      ) ||
      typeof workflow.mcpExpanded !== "boolean" ||
      (workflow.manualExpanded !== undefined &&
        typeof workflow.manualExpanded !== "boolean") ||
      (workflow.mcpSetupExpanded !== undefined &&
        typeof workflow.mcpSetupExpanded !== "boolean")
    ) {
      return false;
    }
  }
  return true;
}

export const LOCAL_STATE_STORAGE_KEY = "nucb.local-state";

const defaultLocalState = (): LocalState => ({ version: 1 });

export function readLocalState(): LocalState {
  if (typeof window === "undefined") return defaultLocalState();

  try {
    const savedState = window.localStorage.getItem(LOCAL_STATE_STORAGE_KEY);
    if (!savedState) return defaultLocalState();

    const parsedState: unknown = JSON.parse(savedState);
    return isLocalState(parsedState) ? parsedState : defaultLocalState();
  } catch {
    return defaultLocalState();
  }
}

export function setLocalState<Key extends Exclude<keyof LocalState, "version">>(
  key: Key,
  value: LocalState[Key],
) {
  if (typeof window === "undefined") return;

  const nextState: LocalState = {
    ...readLocalState(),
    version: 1,
    [key]: value,
  };

  try {
    window.localStorage.setItem(
      LOCAL_STATE_STORAGE_KEY,
      JSON.stringify(nextState),
    );
  } catch {
    // Storage can be unavailable or full. The in-memory UI state still works.
  }
}
