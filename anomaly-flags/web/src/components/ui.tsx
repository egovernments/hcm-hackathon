import { useCallback, useEffect, useRef, useState, type DependencyList, type ReactNode } from "react";
import { ApiError } from "../api/client";
import type { Severity } from "../api/types";
import { SEVERITY, type Tone } from "../labels";

export function Chip({ tone = "grey", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className={`k ${tone}`} title={title}>
      {children}
    </span>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <div className="row" role="status">
      <span className="spin" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function errorText(error: unknown): string {
  return error instanceof ApiError || error instanceof Error ? error.message : "Something went wrong";
}

export function ErrorNote({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="note err row" role="alert">
      <span className="grow">{errorText(error)}</span>
      {onRetry && (
        <button className="s small-btn" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children && <p className="muted">{children}</p>}
      {action}
    </div>
  );
}

/** A grey placeholder shaped like the content that is loading. */
export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="skeleton" aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <i key={i} style={{ width: `${90 - i * 12}%` }} />
      ))}
    </div>
  );
}

/**
 * Load data when `deps` change and on demand; keeps the last good value while reloading.
 * `reloadWhen`: anything else that should load again when it changes.
 */
export function useLoad<T>(load: () => Promise<T>, deps: DependencyList, reloadWhen: unknown = null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `deps` are checked at each call site
  const run = useCallback(load, deps);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const value = await run();
      if (alive.current) {
        setData(value);
        setError(null);
      }
    } catch (e) {
      if (alive.current) setError(e);
    } finally {
      if (alive.current) setLoading(false);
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

/** Reveals what is behind a number or a word without leaving the page. */
export function Disclosure({ summary, children, open }: { summary: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details className="disclosure" open={open}>
      <summary>{summary}</summary>
      <div>{children}</div>
    </details>
  );
}

export function Meter({ value, tone = "blue" }: { value: number; tone?: Tone }) {
  const width = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  return (
    <span className="meter" role="img" aria-label={`${Math.round(width)} percent`}>
      <i className={tone} style={{ width: `${width}%` }} />
    </span>
  );
}

export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 34 34" aria-hidden="true">
      <path d="M17 2l13 7.5v15L17 32 4 24.5v-15z" fill="#0b5f58" />
      <path
        d="M10 17h4l2-5 3 10 2-5h3"
        fill="none"
        stroke="#fff"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Severity as a word and one to three bars, so it never depends on colour alone. */
export function SeverityMark({ severity, count = 1 }: { severity: Severity; count?: number }) {
  return (
    <span className={`sev ${severity.toLowerCase()}`}>
      <span className="sevbars" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {count > 1 ? `${count} ` : ""}
      {SEVERITY[severity].text}
    </span>
  );
}
