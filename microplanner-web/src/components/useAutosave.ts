import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../api/client";
import { isSaving } from "../lib/saving";

const TRY_AGAIN_MS = 10_000; // a bad connection

export type AutosaveState = "saved" | "waiting" | "saving" | "failed";

interface Options<T> {
  /** What the server has now. */
  saved: T;
  save: (value: T) => Promise<unknown>;
  /** False while the value makes no sense yet, such as half a date. */
  canSave?: (value: T) => boolean;
  /** How long nothing must change first. */
  afterMs?: number;
}

/**
 * Saves a value by itself: a moment after the last change, with `flush`, and when the page is left. So there is no
 * "Save" to forget.
 */
export function useAutosave<T>(value: T, { saved, save, canSave = () => true, afterMs = 800 }: Options<T>) {
  const [state, setState] = useState<AutosaveState>("saved");
  const [error, setError] = useState<unknown>(null);
  const now = useRef({ value, save, canSave });
  useEffect(() => {
    now.current = { value, save, canSave };
  });
  const text = JSON.stringify(value);
  const stored = useRef(JSON.stringify(saved)); // what the server has, to compare with
  const running = useRef<Promise<unknown> | null>(null);

  /** Save now. False: the server does not have the value. */
  const flush = useCallback(async (): Promise<boolean> => {
    while (running.current) await running.current.catch(() => undefined);
    const sending = now.current;
    const sent = JSON.stringify(sending.value);
    if (sent === stored.current) return true;
    if (!sending.canSave(sending.value)) return false;
    setState("saving");
    try {
      running.current = isSaving(sending.save(sending.value));
      await running.current;
      stored.current = sent;
      setError(null);
      setState(JSON.stringify(now.current.value) === sent ? "saved" : "waiting");
      return true;
    } catch (e) {
      setError(e);
      setState("failed");
      return false;
    } finally {
      running.current = null;
    }
  }, []);

  useEffect(() => {
    if (text === stored.current) {
      if (!running.current) setState("saved"); // changed back before it was saved
      return;
    }
    setState("waiting");
    const timer = setTimeout(() => void flush(), afterMs);
    return () => clearTimeout(timer);
  }, [text, afterMs, flush]);

  useEffect(() => {
    // The server said why it does not want it: the same again would not help.
    if (state !== "failed" || (error instanceof ApiError && error.status >= 400 && error.status < 500)) return;
    const timer = setTimeout(() => void flush(), TRY_AGAIN_MS);
    return () => clearTimeout(timer);
  }, [state, error, flush]);

  useEffect(() => () => void flush(), [flush]); // another page of the app

  useEffect(() => {
    if (state === "saved") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [state]);

  return { state, error, flush };
}
