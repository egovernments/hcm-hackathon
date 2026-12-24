import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../../api/client";
import { fillApi } from "../../api/collect";
import type { Answers, FillForm } from "../../api/collectTypes";

const SAVE_AFTER_MS = 1500; // after the last change
const TRY_AGAIN_MS = 10_000; // a bad connection

/** conflict: the same link was changed on another device, so this copy must not overwrite it. */
export type SaveState = "saved" | "waiting" | "saving" | "failed" | "conflict";

/**
 * The answers on this page, saved by themselves. Every save says which copy it changed (`save_number`), so saves
 * go one after the other and never cross.
 */
export function useDraft(token: string, form: FillForm) {
  const [answers, setAnswers] = useState<Answers>(form.answers);
  const [state, setState] = useState<SaveState>("saved");
  const [error, setError] = useState<unknown>(null);
  const latest = useRef(answers);
  const saved = useRef(answers);
  const number = useRef(form.save_number);
  const running = useRef<Promise<unknown> | null>(null);

  /** One request at a time; gives back what the server said, or throws. */
  const inTurn = useCallback(async <T>(send: (saveNumber: number, answers: Answers) => Promise<T>): Promise<T> => {
    while (running.current) await running.current.catch(() => undefined);
    const sending = latest.current;
    const request = send(number.current, sending);
    running.current = request;
    try {
      const result = await request;
      saved.current = sending;
      return result;
    } finally {
      running.current = null;
    }
  }, []);

  const save = useCallback(async () => {
    if (latest.current === saved.current) return;
    setState("saving");
    try {
      number.current = (await inTurn((n, a) => fillApi.save(token, n, a))).save_number;
      setError(null);
      setState(latest.current === saved.current ? "saved" : "waiting");
    } catch (e) {
      setError(e);
      setState(e instanceof ApiError && e.status === 409 ? "conflict" : "failed");
    }
  }, [inTurn, token]);

  const change = useCallback((next: Answers) => {
    latest.current = next;
    setAnswers(next);
    setState((now) => (now === "conflict" ? now : "waiting"));
  }, []);

  useEffect(() => {
    if (state !== "waiting" && state !== "failed") return;
    const timer = setTimeout(() => void save(), state === "waiting" ? SAVE_AFTER_MS : TRY_AGAIN_MS);
    return () => clearTimeout(timer);
  }, [state, answers, save]);

  useEffect(() => {
    if (state === "saved" || state === "conflict") return; // a conflict is put right by loading the page again
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [state]);

  const submit = useCallback(() => inTurn((n, a) => fillApi.submit(token, n, a)), [inTurn, token]);
  return { answers, change, state, error, save, submit };
}
