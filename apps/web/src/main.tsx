import React from "react";
import { registerSW } from "virtual:pwa-register";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import "./styles/global.css";
import { App } from "./App.js";
import { AuthQueryCacheBoundary } from "./components/auth/AuthQueryCacheBoundary.js";

const updateServiceWorker = registerSW({
  immediate: true,
  onOfflineReady() {
    window.dispatchEvent(new CustomEvent("app:offline-ready"));
  },
  onNeedRefresh() {
    window.dispatchEvent(new CustomEvent("app:update-available", {
      detail: { update: updateServiceWorker },
    }));
  },
  onRegisterError(error) {
    window.dispatchEvent(new CustomEvent("app:offline-unavailable", {
      detail: error instanceof Error ? error.message : "Offline app resources could not be installed.",
    }));
  },
});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 15_000 },
  },
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthQueryCacheBoundary>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </AuthQueryCacheBoundary>
    </QueryClientProvider>
  </React.StrictMode>,
);
