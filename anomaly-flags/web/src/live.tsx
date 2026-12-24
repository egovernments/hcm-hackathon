// The live picture: /api/state, asked for again every few seconds while the page is visible. The last good answer stays on
// screen when a request fails, and `offline` says so, so a short network drop never blanks the dashboard.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "./api/client";
import type { AppState } from "./api/types";
import { config } from "./config";
import { setZone } from "./lib/format";

interface Live {
  state: AppState | null;
  loading: boolean;
  offline: boolean;
  error: unknown;
  refresh: () => Promise<void>;
}
const Ctx = createContext<Live | null>(null);

export function LiveProvider({ children, pollMs = config.pollMs }: { children: ReactNode; pollMs?: number }) {
  const [state, setState] = useState<AppState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const next = await api.state();
      setZone(next.timezone);
      setState(next);
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const tick = () => document.visibilityState !== "hidden" && void refresh();
    const timer = window.setInterval(tick, pollMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [refresh, pollMs]);

  const value = useMemo(
    () => ({ state, loading, offline: state !== null && error !== null, error, refresh }),
    [state, loading, error, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLive(): Live {
  const v = useContext(Ctx);
  if (!v) throw new Error("useLive needs a LiveProvider");
  return v;
}
