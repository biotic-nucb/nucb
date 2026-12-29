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

function applyStoredTheme() {
  applyTheme(readLocalState().appearance?.darkMode ?? false);
}

function syncThemeFromStorage(event: StorageEvent) {
  if (event.key === LOCAL_STATE_STORAGE_KEY || event.key === null)
    applyStoredTheme();
}

export function initializeTheme() {
  applyStoredTheme();
  window.addEventListener("storage", syncThemeFromStorage);
}

export function setDarkMode(darkMode: boolean) {
  setLocalState("appearance", { darkMode });
  applyTheme(darkMode);
}

function subscribe(listener: () => void) {
  window.addEventListener(themeChange, listener);
  return () => window.removeEventListener(themeChange, listener);
}

export function useDarkMode() {
  return useSyncExternalStore(
    subscribe,
    () => document.documentElement.dataset.theme === "dark",
    () => false,
  );
}
