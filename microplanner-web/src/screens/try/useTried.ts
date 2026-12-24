// Asks the server what the tried figures would give, once the user stops typing. Only the answer to the last set
// of figures counts. Nothing is stored on the server.

import { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { RateChange, Tried } from "../../api/types";

const WAIT_MS = 400;

export function useTried(planId: string, changes: RateChange[]) {
  const [tried, setTried] = useState<Tried | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const key = JSON.stringify(changes);

  useEffect(() => {
    const asked: RateChange[] = JSON.parse(key) as RateChange[];
    if (!asked.length) {
      setTried(null);
      setError(null);
      setLoading(false);
      return;
    }
    let current = true;
    setLoading(true);
    const timer = setTimeout(() => {
      api.tryRates(planId, asked).then(
        (result) => {
          if (!current) return;
          setTried(result);
          setError(null);
          setLoading(false);
        },
        (e: unknown) => {
          if (!current) return;
          setError(e);
          setLoading(false);
        },
      );
    }, WAIT_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [planId, key]);

  return { tried, error, loading };
}
