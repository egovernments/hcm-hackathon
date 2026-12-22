import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App.jsx";
import { ToastProvider } from "./components/ui.jsx";
import { ApiError } from "./services/errors.js";
import { LOCAL_SESSION } from "./services/http.js";
import "./styles/fieldwatch.css";

const queryClient = new QueryClient({
  queryCache: new QueryCache({
    // A lapsed session anywhere sends the user to sign-in, then back. With
    // the tab-only sign-in a 401 means the engine's access token is missing
    // or wrong, which signing in again cannot fix; the screens say so.
    onError: (error) => {
      if (!LOCAL_SESSION && error instanceof ApiError && error.status === 401) queryClient.setQueryData(["me"], null);
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      refetchOnWindowFocus: false,
      retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
    },
  },
});

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <ToastProvider>
          <App />
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
