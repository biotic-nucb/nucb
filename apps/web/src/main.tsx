import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import {
  focusManager,
  QueryClient,
  MutationCache,
  QueryClientProvider,
} from "@tanstack/react-query";
import { App } from "./app/App.js";
import "./styles/myst.css";
import "./styles/global.css";
import "./styles/dark-mode.css";
import "./components/segmented-control.css";
import { initializeTheme } from "./lib/theme.js";

document.title = import.meta.env.DEV
  ? "NucleusB [Dev]"
  : import.meta.env.VITE_NUCB_DEPLOYMENT_ENVIRONMENT === "staging"
    ? "NucleusB [Stag]"
    : "NucleusB";

initializeTheme();

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");

const queryClient = new QueryClient({
  mutationCache: new MutationCache({
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["home"] });
    },
  }),
  defaultOptions: { queries: { staleTime: 15_000, retry: 1 } },
});

// Also handle returning to an already-visible browser window.
focusManager.setEventListener((onFocus) => {
  const refresh = () => onFocus();
  window.addEventListener("visibilitychange", refresh);
  window.addEventListener("focus", refresh);
  return () => {
    window.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("focus", refresh);
  };
});

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
