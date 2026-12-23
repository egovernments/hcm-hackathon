import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { callsInFlight } from "./api";
import { readChoice, writeChoice } from "./logic";

/* What the frame gives every screen: programmes, colours and names, toast, error banner, refresh. */
export const Frame = createContext(null);
export const useFrame = () => useContext(Frame);

/* Choices kept for the browser session, under the same names the plain pages use. */
export function useRemembered(name, initial = null) {
  const [value, setValue] = useState(() => readChoice(window.sessionStorage, name, initial));
  const set = useCallback((v) => {
    setValue(v);
    writeChoice(window.sessionStorage, name, v);
  }, [name]);
  return [value, set];
}

/* Load a screen's data: on arrival, when `deps` change, on Refresh, and every `every` ms when given.
   A failed background refresh keeps what is on screen; any other failure is shown with "Try again". */
export function useLoad(load, deps = [], { every } = {}) {
  const frame = useFrame();
  const frameRef = useRef(frame); frameRef.current = frame;
  const loadRef = useRef(load); loadRef.current = load;
  const [data, setData] = useState(null);
  const turn = useRef(0), timer = useRef(null);

  const run = useCallback(async (quiet = false) => {
    const mine = ++turn.current;
    const f = frameRef.current;
    clearTimeout(timer.current);
    if (!quiet) f.showError(null);
    f.setBusy(true);
    try {
      const fresh = await loadRef.current();
      if (mine !== turn.current) return;
      setData(fresh);
      f.markUpdated();
    } catch (err) {
      if (mine !== turn.current) return;
      if (!quiet || err.signIn) f.showError(err, () => run(false));
    } finally {
      f.setBusy(false);
      if (mine === turn.current && every) {
        const tick = () => {
          if (!document.hidden && !callsInFlight()) run(true);
          else timer.current = setTimeout(tick, 5000);
        };
        timer.current = setTimeout(tick, every);
      }
    }
  }, [every]);

  const drop = useCallback(() => { turn.current++; clearTimeout(timer.current); }, []);   // a late answer is ignored
  const depsKey = JSON.stringify(deps);
  useEffect(() => {
    run(false);
    return drop;
  }, [depsKey, frame.refreshTick, run, drop]);

  useEffect(() => {
    const seen = () => { if (!document.hidden && every) run(true); };
    const online = () => run(false);
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("online", online);
    return () => { document.removeEventListener("visibilitychange", seen); window.removeEventListener("online", online); };
  }, [run, every]);

  return { data, reload: () => run(false) };
}

/* The helpers that need no browser are in logic.js; screens import them from here as before. */
export { pct, short, plural, isoDay, niceDay, words, ruleText } from "./logic";
