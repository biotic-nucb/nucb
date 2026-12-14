import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Annotation, Compartment, EditorState } from "@codemirror/state";
import { markdown } from "@codemirror/lang-markdown";
import {
  defaultHighlightStyle,
  HighlightStyle,
  syntaxHighlighting,
} from "@codemirror/language";
import {
  getChunks,
  getOriginalDoc,
  unifiedMergeView,
  type Chunk,
} from "@codemirror/merge";
import { basicSetup, EditorView } from "codemirror";
import type { ChangeProposalReviewData } from "@nucb/contracts";

const externalUpdate = Annotation.define<boolean>();

const darkSyntax: Record<string, string> = {
  "#404740": "#aab6c8",
  "#708": "#dcb2ff",
  "#219": "#bab6ff",
  "#164": "#8cdbad",
  "#a11": "#ffaca3",
  "#e40": "#ffbd8e",
  "#00f": "#9fb6ff",
  "#30a": "#c7b7ff",
  "#085": "#82d8b5",
  "#167": "#8ed5e5",
  "#256": "#9acdda",
  "#00c": "#a7bdff",
  "#940": "#d7bc8f",
  "#f00": "#ff9e95",
};
// CSS color-scheme switches token colors without recreating the editor or its undo history.
const adaptiveSyntax = syntaxHighlighting(
  HighlightStyle.define(
    defaultHighlightStyle.specs.map((style) => ({
      ...style,
      ...(typeof style.color === "string"
        ? {
            color: `light-dark(${style.color}, ${darkSyntax[style.color] ?? "#e7edf6"})`,
          }
        : {}),
    })),
  ),
);

const baseTheme = EditorView.theme({
  "&": {
    color: "var(--ink)",
    backgroundColor: "var(--surface)",
  },
  ".cm-content": {
    padding: "0.8rem 0",
    caretColor: "var(--ink)",
  },
  ".cm-line": {
    padding: "0 0.85rem",
  },
  ".cm-scroller": {
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    fontSize: "0.875rem",
    lineHeight: "1.45",
  },
  ".cm-gutters": {
    color: "var(--muted)",
    backgroundColor: "var(--surface-soft)",
    borderRight: "1px solid var(--line)",
  },
  ".cm-activeLine, .cm-activeLineGutter": {
    backgroundColor: "rgb(49 87 213 / 7%)",
  },
  "&.cm-focused": {
    outline: "2px solid rgb(49 87 213 / 42%)",
    outlineOffset: "2px",
  },
});

function heightTheme(minHeight: string) {
  return EditorView.theme({
    "&": { minHeight },
    ".cm-scroller": { minHeight },
  });
}

function replaceDocument(view: EditorView, value: string) {
  const current = view.state.doc.toString();
  if (current === value) return;
  view.dispatch({
    changes: { from: 0, to: current.length, insert: value },
    annotations: externalUpdate.of(true),
  });
}

export type MarkdownEditorHandle = {
  insert(text: string): void;
  focus(): void;
  scrollElement(): HTMLElement | null;
  visibleSourceLine(): number;
  scrollTopForLine(line: number): number;
};

export const MarkdownEditor = forwardRef<
  MarkdownEditorHandle,
  {
    value: string;
    onChange(value: string): void;
    ariaLabel: string;
    readOnly?: boolean;
    minHeight?: string;
    onSourceActivity?(): void;
  }
>(function MarkdownEditor(
  {
    value,
    onChange,
    ariaLabel,
    readOnly = false,
    minHeight = "24rem",
    onSourceActivity,
  },
  forwardedRef,
) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onSourceActivityRef = useRef(onSourceActivity);
  onChangeRef.current = onChange;
  onSourceActivityRef.current = onSourceActivity;

  useImperativeHandle(forwardedRef, () => ({
    insert(text: string) {
      const editor = view.current;
      if (!editor) return;
      const range = editor.state.selection.main;
      editor.dispatch({
        changes: { from: range.from, to: range.to, insert: text },
        selection: { anchor: range.from + text.length },
        scrollIntoView: true,
      });
      editor.focus();
    },
    focus() {
      view.current?.focus();
    },
    scrollElement() {
      return view.current?.scrollDOM ?? null;
    },
    visibleSourceLine() {
      const editor = view.current;
      if (!editor) return 1;
      const height = Math.max(
        0,
        editor.scrollDOM.getBoundingClientRect().top - editor.documentTop,
      );
      const block = editor.lineBlockAtHeight(height);
      return (
        editor.state.doc.lineAt(block.from).number +
        Math.min(
          1,
          Math.max(0, (height - block.top) / Math.max(1, block.height)),
        )
      );
    },
    scrollTopForLine(line: number) {
      const editor = view.current;
      if (!editor) return 0;
      const lineNumber = Math.min(
        editor.state.doc.lines,
        Math.max(1, Math.floor(line)),
      );
      const block = editor.lineBlockAt(editor.state.doc.line(lineNumber).from);
      return (
        block.top +
        (line - lineNumber) * block.height +
        editor.documentPadding.top
      );
    },
  }));

  useEffect(() => {
    if (!host.current) return;
    const editor = new EditorView({
      parent: host.current,
      doc: value,
      extensions: [
        basicSetup,
        adaptiveSyntax,
        markdown(),
        EditorView.lineWrapping,
        baseTheme,
        heightTheme(minHeight),
        EditorView.editable.of(!readOnly),
        EditorView.contentAttributes.of({ "aria-label": ariaLabel }),
        EditorView.updateListener.of((update) => {
          if (
            update.view.hasFocus &&
            (update.selectionSet || update.docChanged || update.focusChanged)
          ) {
            onSourceActivityRef.current?.();
          }
          if (
            update.docChanged &&
            !update.transactions.some((transaction) =>
              transaction.annotation(externalUpdate),
            )
          ) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });
    view.current = editor;
    return () => {
      view.current = null;
      editor.destroy();
    };
  }, [ariaLabel, minHeight, readOnly]);

  useEffect(() => {
    if (view.current) replaceDocument(view.current, value);
  }, [value]);

  return <div className="markdown-editor" ref={host} />;
});

export function MarkdownDiffViewer({
  value,
  originalValue,
  ariaLabel,
}: {
  value: string;
  originalValue: string;
  ariaLabel: string;
}) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host.current || value === originalValue) return;
    const editor = new EditorView({
      parent: host.current,
      doc: value,
      extensions: [
        basicSetup,
        adaptiveSyntax,
        markdown(),
        EditorView.lineWrapping,
        baseTheme,
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        EditorView.contentAttributes.of({ "aria-label": ariaLabel }),
        unifiedMergeView({
          original: originalValue,
          mergeControls: false,
          collapseUnchanged: { margin: 3, minSize: 8 },
        }),
      ],
    });
    return () => editor.destroy();
  }, [value, originalValue, ariaLabel]);

  return value === originalValue ? (
    <p role="status">No changes from the published version.</p>
  ) : (
    <div className="markdown-editor markdown-diff-viewer" ref={host} />
  );
}

type ContentHunk = ChangeProposalReviewData["hunks"][number];

function sameChunk(a: Chunk, b: Chunk) {
  return (
    a.fromA === b.fromA &&
    a.toA === b.toA &&
    a.fromB === b.fromB &&
    a.toB === b.toB
  );
}

function removedChunk(before: readonly Chunk[], after: readonly Chunk[]) {
  let index = 0;
  while (
    index < before.length &&
    index < after.length &&
    sameChunk(before[index], after[index])
  )
    index += 1;
  return { chunk: before[Math.min(index, before.length - 1)], index };
}

function includesChange(segment: string, change: string) {
  return (
    change.length === 0 || segment.includes(change) || change.includes(segment)
  );
}

function hunksForChunk(
  chunk: Chunk,
  chunkIndex: number,
  chunkCount: number,
  original: string,
  modified: string,
  pendingHunks: ContentHunk[],
) {
  const originalPart = original.slice(chunk.fromA, chunk.endA);
  const modifiedPart = modified.slice(chunk.fromB, chunk.endB);
  const matches = pendingHunks.filter(
    (hunk) =>
      includesChange(originalPart, hunk.current) &&
      includesChange(modifiedPart, hunk.proposed),
  );
  if (matches.length) return matches;
  if (chunkCount === pendingHunks.length)
    return pendingHunks[chunkIndex] ? [pendingHunks[chunkIndex]] : [];
  const fallback =
    pendingHunks[
      Math.min(
        pendingHunks.length - 1,
        Math.floor((chunkIndex * pendingHunks.length) / chunkCount),
      )
    ];
  return fallback ? [fallback] : [];
}

export type MarkdownMergeEditorHandle = {
  focusHunk(hunkId: string): void;
};

type MarkdownMergeEditorProps = {
  value: string;
  originalValue: string;
  hunks: ContentHunk[];
  dispositions: Record<string, string>;
  onChange(value: string): void;
  onResolve(
    hunkIds: string[],
    disposition: "accepted" | "rejected",
    value: string,
  ): void;
  ariaLabel: string;
  minHeight?: string;
};

export const MarkdownMergeEditor = forwardRef<
  MarkdownMergeEditorHandle,
  MarkdownMergeEditorProps
>(function MarkdownMergeEditor(
  {
    value,
    originalValue,
    hunks,
    dispositions,
    onChange,
    onResolve,
    ariaLabel,
    minHeight = "34rem",
  },
  ref,
) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const mergeConfiguration = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onResolveRef = useRef(onResolve);
  const hunksRef = useRef(hunks);
  const dispositionsRef = useRef(dispositions);
  onChangeRef.current = onChange;
  onResolveRef.current = onResolve;
  hunksRef.current = hunks;
  dispositionsRef.current = dispositions;

  useImperativeHandle(ref, () => ({
    focusHunk(hunkId: string) {
      const editor = view.current;
      if (!editor) return;
      const chunks = getChunks(editor.state)?.chunks ?? [];
      const pendingHunks = hunksRef.current.filter(
        (hunk) =>
          hunk.kind === "content" &&
          !hunk.collisionId &&
          (dispositionsRef.current[hunk.id] ?? hunk.disposition) === "pending",
      );
      const original = getOriginalDoc(editor.state).toString();
      const modified = editor.state.doc.toString();
      const chunk = chunks.find((candidate, index) =>
        hunksForChunk(
          candidate,
          index,
          chunks.length,
          original,
          modified,
          pendingHunks,
        ).some((hunk) => hunk.id === hunkId),
      );
      if (!chunk) return;
      editor.dispatch({
        selection: { anchor: Math.min(chunk.fromB, editor.state.doc.length) },
        scrollIntoView: true,
      });
      editor.focus();
    },
  }));

  useEffect(() => {
    if (!host.current) return;
    const editor = new EditorView({
      parent: host.current,
      doc: value,
      extensions: [
        basicSetup,
        adaptiveSyntax,
        markdown(),
        EditorView.lineWrapping,
        baseTheme,
        heightTheme(minHeight),
        EditorView.contentAttributes.of({ "aria-label": ariaLabel }),
        mergeConfiguration.current.of(
          unifiedMergeView({
            original: originalValue,
            allowInlineDiffs: true,
            collapseUnchanged: { margin: 3, minSize: 8 },
          }),
        ),
        EditorView.updateListener.of((update) => {
          if (
            update.transactions.some((transaction) =>
              transaction.annotation(externalUpdate),
            )
          )
            return;
          const resolution = update.transactions.find(
            (transaction) =>
              transaction.isUserEvent("accept") ||
              transaction.isUserEvent("revert"),
          );
          if (resolution) {
            const before = getChunks(update.startState)?.chunks ?? [];
            const after = getChunks(update.state)?.chunks ?? [];
            if (!before.length) return;
            const { chunk, index } = removedChunk(before, after);
            if (!chunk) return;
            const pendingHunks = hunksRef.current.filter(
              (hunk) =>
                hunk.kind === "content" &&
                !hunk.collisionId &&
                (dispositionsRef.current[hunk.id] ?? hunk.disposition) ===
                  "pending",
            );
            const matched = hunksForChunk(
              chunk,
              index,
              before.length,
              getOriginalDoc(update.startState).toString(),
              update.startState.doc.toString(),
              pendingHunks,
            );
            if (matched.length) {
              onResolveRef.current(
                matched.map((hunk) => hunk.id),
                resolution.isUserEvent("accept") ? "accepted" : "rejected",
                update.state.doc.toString(),
              );
            }
            return;
          }
          if (update.docChanged)
            onChangeRef.current(update.state.doc.toString());
        }),
      ],
    });
    view.current = editor;
    return () => {
      view.current = null;
      editor.destroy();
    };
  }, [ariaLabel, minHeight]);

  useEffect(() => {
    if (view.current) replaceDocument(view.current, value);
  }, [value]);

  useEffect(() => {
    if (!view.current) return;
    view.current.dispatch({
      effects: mergeConfiguration.current.reconfigure(
        unifiedMergeView({
          original: originalValue,
          allowInlineDiffs: true,
          collapseUnchanged: { margin: 3, minSize: 8 },
        }),
      ),
      annotations: externalUpdate.of(true),
    });
  }, [originalValue]);

  return <div className="markdown-editor markdown-merge-editor" ref={host} />;
});
