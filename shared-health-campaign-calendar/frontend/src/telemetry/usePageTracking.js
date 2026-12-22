import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { trackPageView } from "./index";

/** Sends one page_view per route change. Mount once, inside the router. */
export const usePageTracking = () => {
  const location = useLocation();
  useEffect(() => {
    // Let the page set document.title first.
    const id = setTimeout(() => trackPageView(window.location.pathname), 0);
    return () => clearTimeout(id);
  }, [location.pathname]);
};
