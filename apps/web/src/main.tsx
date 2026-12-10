import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import "./styles/global.css";
import { App } from "./App.js";
import { AuthQueryCacheBoundary } from "./components/auth/AuthQueryCacheBoundary.js";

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
