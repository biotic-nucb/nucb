import { useSyncExternalStore } from "react";
import {
  LOCAL_STATE_STORAGE_KEY,
  readLocalState,
  setLocalState,
} from "./local-state.js";

const themeChange = "nucb:theme-change";

function applyTheme(darkMode: boolean) {
  document.documentElement.dataset.theme = darkMode ? "dark" : "light";
  // MyST's Tailwind styles also use the standard dark class.
  document.documentElement.classList.toggle("dark", darkMode);
  window.dispatchEvent(new Event(themeChange));
}

export function initializeTheme() {
  applyTheme(readLocalState().appearance?.darkMode ?? false);
}

export function setDarkMode(darkMode: boolean) {
  setLocalState("appearance", { darkMode });
  applyTheme(darkMode);
}

function subscribe(listener: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === LOCAL_STATE_STORAGE_KEY || event.key === null)
      initializeTheme();
  };
  window.addEventListener(themeChange, listener);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(themeChange, listener);
    window.removeEventListener("storage", storage);
  };
}

export function useDarkMode() {
  return useSyncExternalStore(
    subscribe,
    () => document.documentElement.dataset.theme === "dark",
    () => false,
  );
}
