import { useCallback, useEffect, useState, type DependencyList, type ReactNode } from "react";
import { ApiError } from "../api/client";
import type { Tone } from "../labels";
import { allSaved } from "../lib/saving";

export function Chip({ tone = "grey", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`k ${tone}`}>{children}</span>;
}

export function Spinner({ label }: { label: string }) {
  return (
    <div className="row" role="status">
      <span className="spin" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const text = error instanceof ApiError || error instanceof Error ? error.message : "Something went wrong";
  return (
    <p className="note err" role="alert">
      {text}
    </p>
  );
}

/** A design feature this app does not offer yet. Shown, not faked. */
export function NotYet({
  title,
  chip = "Not in the backend yet",
  children,
}: {
  title: string;
  chip?: string;
  children: ReactNode;
}) {
  return (
    <div className="later">
      <strong>{title}</strong> <Chip>{chip}</Chip>
      <div className="small" style={{ marginTop: 6 }}>
        {children}
      </div>
    </div>
  );
}

/**
 * Load data when `deps` change and on demand; keeps the last good value while reloading.
 * - `deps`: what `load` uses, like `useCallback`. ESLint checks every call (additionalHooks in eslint.config.js).
 * - `reloadWhen`: anything else that should load again when it changes, such as a counter of changes.
 */
export function useLoad<T>(load: () => Promise<T>, deps: DependencyList, reloadWhen: unknown = null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `deps` are checked at each call site, see above
  const run = useCallback(load, deps);
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      await allSaved(); // of the page before this one
      setData(await run());
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [run]);
  useEffect(() => {
    void reload();
  }, [reload, reloadWhen]);
  return { data, setData, error, loading, reload };
}

/** Run one user action at a time, with its error. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await action();
    } catch (e) {
      setError(e);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, setError };
}
