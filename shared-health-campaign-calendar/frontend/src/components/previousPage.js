/**
 * The page the visitor came from, kept for this browser tab (as the prototype's "hcc-prev"), so a page's
 * Back can return there instead of always to the globe.
 */
import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

const KEY = "shcc-prev";

export const previousPage = () => {
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
};

/** Remembers the last page each time the address changes. */
export const useRememberPreviousPage = () => {
  const { pathname } = useLocation();
  const here = useRef(null);
  useEffect(() => {
    if (here.current && here.current !== pathname) {
      try {
        window.sessionStorage.setItem(KEY, here.current);
      } catch {
        // Storage can be blocked; Back then goes to its usual page.
      }
    }
    here.current = pathname;
  }, [pathname]);
};
