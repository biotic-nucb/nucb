import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { MarkdownEditorHandle } from "../components/MarkdownEditor.js";

type Anchor = { line: number; top: number };
type Pane = "source" | "preview";

export function interpolateScrollPosition(
  anchors: Anchor[],
  position: number,
  from: keyof Anchor,
): number {
  const to = from === "line" ? "top" : "line";
  if (!anchors.length) return 0;
  if (position <= anchors[0][from]) return anchors[0][to];
  for (let index = 1; index < anchors.length; index += 1) {
    const previous = anchors[index - 1];
    const next = anchors[index];
    if (position > next[from]) continue;
    const progress =
      (position - previous[from]) / Math.max(1, next[from] - previous[from]);
    return previous[to] + progress * (next[to] - previous[to]);
  }
  return anchors[anchors.length - 1][to];
}

export function useMystScrollSync(
  editorRef: RefObject<MarkdownEditorHandle | null>,
  previewRef: RefObject<HTMLDivElement | null>,
  sourceValue: string,
  renderedValue: string,
  readOnly: boolean,
) {
  const values = useRef({ sourceValue, renderedValue });
  values.current = { sourceValue, renderedValue };
  const activity = useRef<(() => void) | null>(null);
  const refresh = useRef<(() => void) | null>(null);
  const onSourceActivity = useCallback(() => activity.current?.(), []);

  useEffect(() => {
    const editor = editorRef.current;
    const source = editor?.scrollElement();
    const preview = previewRef.current;
    const content = preview?.querySelector<HTMLElement>(".myst-content");
    if (!editor || !source || !preview || !content) return;

    let leader: Pane = "source";
    let frame = 0;
    let dirty = true;
    let anchors: Anchor[] = [];
    const expectedScroll = new WeakMap<HTMLElement, number>();

    function measureAnchors() {
      const origin = preview!.getBoundingClientRect().top + preview!.clientTop;
      const measured = Array.from(
        content!.querySelectorAll<HTMLElement>("[data-source-line]"),
      )
        .flatMap((element) => {
          const child = element.firstElementChild;
          if (!child || !child.getClientRects().length) return [];
          const rect = child.getBoundingClientRect();
          if (!rect.height) return [];
          return [
            {
              line: Number(element.dataset.sourceLine),
              top: rect.top - origin + preview!.scrollTop,
            },
          ];
        })
        .sort((a, b) => a.line - b.line || a.top - b.top);
      anchors = [{ line: 1, top: 0 }];
      for (const anchor of measured) {
        const previous = anchors[anchors.length - 1];
        // Skip duplicate source locations, hidden content, and reordered footnotes.
        if (anchor.line > previous.line && anchor.top > previous.top)
          anchors.push(anchor);
      }
      anchors.push({
        line: values.current.renderedValue.split("\n").length + 1,
        top: preview!.scrollHeight,
      });
      dirty = false;
    }

    function setScroll(element: HTMLElement, top: number) {
      const target = Math.max(
        0,
        Math.min(top, element.scrollHeight - element.clientHeight),
      );
      if (Math.abs(element.scrollTop - target) < 1) return;
      element.scrollTop = target;
      expectedScroll.set(element, element.scrollTop);
    }

    function synchronize() {
      frame = 0;
      // The preview is debounced; don't map new source lines onto an older rendering.
      if (values.current.sourceValue !== values.current.renderedValue) return;
      if (dirty) measureAnchors();
      const active = leader === "source" ? source! : preview!;
      const follower = leader === "source" ? preview! : source!;
      if (active.scrollTop <= 1) {
        setScroll(follower, 0);
      } else if (
        active.scrollTop >=
        active.scrollHeight - active.clientHeight - 1
      ) {
        setScroll(follower, follower.scrollHeight);
      } else if (leader === "source") {
        setScroll(
          preview!,
          interpolateScrollPosition(
            anchors,
            editor!.visibleSourceLine(),
            "line",
          ),
        );
      } else {
        const line = interpolateScrollPosition(
          anchors,
          preview!.scrollTop,
          "top",
        );
        setScroll(source!, editor!.scrollTopForLine(line));
      }
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(synchronize);
    }

    function claim(pane: Pane) {
      leader = pane;
      expectedScroll.delete(pane === "source" ? source! : preview!);
    }

    const cleanup: (() => void)[] = [];
    for (const [pane, element] of [
      ["source", source],
      ["preview", preview],
    ] as const) {
      const interact = () => claim(pane);
      for (const event of [
        "wheel",
        "pointerdown",
        "touchstart",
        "keydown",
        "focusin",
      ]) {
        element.addEventListener(event, interact, { passive: true });
        cleanup.push(() => element.removeEventListener(event, interact));
      }
      const scroll = () => {
        const expected = expectedScroll.get(element);
        expectedScroll.delete(element);
        if (
          expected !== undefined &&
          Math.abs(element.scrollTop - expected) < 1
        )
          return;
        if (leader === pane) schedule();
      };
      element.addEventListener("scroll", scroll, { passive: true });
      cleanup.push(() => element.removeEventListener("scroll", scroll));
    }

    const invalidate = () => {
      dirty = true;
      schedule();
    };
    // Images, diagrams, wrapping, and delayed preview renders can all change the map.
    const resize = new ResizeObserver(invalidate);
    resize.observe(content);
    resize.observe(source);
    resize.observe(preview);
    const mutation = new MutationObserver(invalidate);
    mutation.observe(content, {
      childList: true,
      subtree: true,
      attributes: true,
    });
    content.addEventListener("load", invalidate, true);
    activity.current = () => {
      claim("source");
      schedule();
    };
    refresh.current = invalidate;

    return () => {
      if (frame) cancelAnimationFrame(frame);
      cleanup.forEach((remove) => remove());
      resize.disconnect();
      mutation.disconnect();
      content.removeEventListener("load", invalidate, true);
      activity.current = null;
      refresh.current = null;
    };
  }, [editorRef, previewRef, readOnly]);

  useEffect(() => refresh.current?.(), [renderedValue]);
  return onSourceActivity;
}
