import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { ViewerContext } from "@nucb/viewers";

type Surface = { behavior: "consume" | "scroll"; cleanup(): void };

/** The document owns input until a reader explicitly activates this viewer. */
export function useViewerInteraction(
  host: RefObject<HTMLDivElement | null>,
  ready: boolean,
) {
  const boundary = useRef<HTMLDivElement>(null);
  const activation = useRef<HTMLButtonElement>(null);
  const restoreActivationFocus = useRef(false);
  const surfaces = useRef(new Map<Element, Surface>());
  const keyboardTarget = useRef<HTMLElement | null>(null);
  const enabled = useRef(false);
  const [active, setActive] = useState(false);

  const deactivate = useCallback((restoreFocus = false) => {
    enabled.current = false;
    restoreActivationFocus.current = restoreFocus;
    setActive(false);
  }, []);
  useLayoutEffect(() => {
    if (!active && restoreActivationFocus.current) {
      restoreActivationFocus.current = false;
      activation.current?.focus({ preventScroll: true });
    }
  }, [active]);
  const activate = () => {
    if (!ready) return;
    enabled.current = true;
    // Remove inert before focusing; React applies the same state on this render.
    if (host.current) {
      host.current.inert = false;
      const target = keyboardTarget.current;
      (target && host.current.contains(target) ? target : host.current).focus({
        preventScroll: true,
      });
    }
    setActive(true);
  };
  const registerWheelSurface: ViewerContext["registerWheelSurface"] =
    useCallback(
      (element, behavior) => {
        if (!host.current?.contains(element))
          throw new Error("Viewer wheel surfaces must be inside their host.");
        surfaces.current.get(element)?.cleanup();
        const styled = element instanceof HTMLElement ? element : undefined;
        const previous = styled?.style.overscrollBehavior;
        if (behavior === "scroll" && styled)
          styled.style.overscrollBehavior = "contain";
        const surface: Surface = {
          behavior,
          cleanup() {
            if (surfaces.current.get(element) !== surface) return;
            if (behavior === "scroll" && styled)
              styled.style.overscrollBehavior = previous ?? "";
            surfaces.current.delete(element);
          },
        };
        surfaces.current.set(element, surface);
        return surface.cleanup;
      },
      [host],
    );

  const registerKeyboardTarget: ViewerContext["registerKeyboardTarget"] =
    useCallback(
      (element) => {
        if (!host.current?.contains(element))
          throw new Error("Viewer keyboard targets must be inside their host.");
        keyboardTarget.current = element;
        return () => {
          if (keyboardTarget.current === element) keyboardTarget.current = null;
        };
      },
      [host],
    );

  useEffect(() => {
    if (!ready) deactivate();
  }, [ready, deactivate]);

  useEffect(() => {
    const element = host.current;
    const shell = boundary.current;
    if (!element || !shell) return;
    const owner = element.ownerDocument;
    const wheel = (event: WheelEvent) => {
      // Preserve browser zoom, including trackpad pinch gestures. Inactive
      // canvases are inert and ignore pointer events, so native page scroll wins.
      if (!enabled.current || event.ctrlKey || event.metaKey) {
        event.stopImmediatePropagation();
        return;
      }
      for (const target of event.composedPath()) {
        if (target === element) break;
        const surface = surfaces.current.get(target as Element);
        if (!surface) continue;
        if (surface.behavior === "consume") {
          if (!event.cancelable) {
            // Never let a library rotate/zoom while the same gesture scrolls.
            event.stopImmediatePropagation();
            return;
          }
          event.preventDefault();
        }
        return;
      }
      // Unregistered space belongs to the page, even while the viewer is active.
      event.stopImmediatePropagation();
    };
    const outside = (event: Event) => {
      if (enabled.current && !shell.contains(event.target as Node))
        deactivate();
    };
    const escape = (event: KeyboardEvent) => {
      if (enabled.current && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        deactivate(true);
      }
    };
    const blur = () => deactivate();
    element.addEventListener("wheel", wheel, { capture: true, passive: false });
    shell.addEventListener("keydown", escape, true);
    owner.addEventListener("pointerdown", outside, true);
    owner.addEventListener("focusin", outside, true);
    owner.defaultView?.addEventListener("blur", blur);
    return () => {
      element.removeEventListener("wheel", wheel, true);
      shell.removeEventListener("keydown", escape, true);
      owner.removeEventListener("pointerdown", outside, true);
      owner.removeEventListener("focusin", outside, true);
      owner.defaultView?.removeEventListener("blur", blur);
    };
  }, [host, deactivate]);

  return {
    boundary,
    activation,
    active,
    activate,
    deactivate,
    registerWheelSurface,
    registerKeyboardTarget,
  };
}
