import { createElement, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import seqviz from "../dist/index.browser.js";
import type { ViewerContext } from "../../../src/index.js";

function SequenceView({
  data,
  context,
  host,
}: {
  data: Record<string, unknown>;
  context: ViewerContext;
  host: HTMLElement;
}) {
  const [selection, setSelection] = useState(data.selection);
  useEffect(() => {
    const registered = new Map<Element, () => void>();
    const sync = () => {
      for (const [element, release] of registered) {
        if (host.contains(element)) continue;
        release();
        registered.delete(element);
      }
      for (const [selector, behavior] of [
        [".la-vz-viewer-circular", "consume"],
        [".la-vz-linear-scroller", "scroll"],
      ] as const) {
        if (behavior === "consume" && data.rotateOnScroll === false) continue;
        const element = host.querySelector(selector);
        if (element && !registered.has(element))
          registered.set(
            element,
            context.registerWheelSurface(element, behavior),
          );
      }
      const keyboard = host.querySelector<HTMLElement>(
        ".la-vz-viewer-event-router",
      );
      if (keyboard && !registered.has(keyboard))
        registered.set(keyboard, context.registerKeyboardTarget(keyboard));
    };
    // SeqViz creates/replaces surfaces after measuring its container.
    const observer = new MutationObserver(sync);
    observer.observe(host, { childList: true, subtree: true });
    sync();
    return () => {
      observer.disconnect();
      registered.forEach((release) => release());
    };
  }, [host, context, data.rotateOnScroll]);
  return createElement(seqviz.SeqViz, {
    ...data,
    // Keep authored selection as the starting point while allowing reader changes.
    ...(data.selection ? { selection, onSelection: setSelection } : {}),
    disableExternalFonts: true,
    style: {
      width: "100%",
      height: "100%",
      background: context.dark ? "#f1f5f9" : "#fff",
      color: "#111827",
    },
  });
}

// Only schema-checked, prepared data reaches this installation's isolated runtime.
export function mount(
  el: HTMLElement,
  data: Record<string, unknown>,
  context: ViewerContext,
  onError: (error: unknown) => void,
) {
  const root = createRoot(el, {
    onUncaughtError: onError,
    onCaughtError: onError,
  });
  root.render(createElement(SequenceView, { data, context, host: el }));
  return () => root.unmount();
}
