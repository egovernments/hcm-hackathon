import { useEffect, useState } from "react";
import useLoad from "./useLoad";

/**
 * useLoad that keeps the last answer on screen and asks again after `delay(answer)`
 * milliseconds; a delay of 0 stops.
 */
const usePolled = (call, delay) => {
  const loaded = useLoad(call);
  const [kept, setKept] = useState({ call: null, data: null });
  const { data, reload } = loaded;

  useEffect(() => {
    if (!data) return undefined;
    setKept({ call, data });
    const wait = delay(data);
    if (!wait) return undefined;
    const timer = setTimeout(reload, wait);
    return () => clearTimeout(timer);
  }, [data, call, delay, reload]);

  return { data: data || (kept.call === call ? kept.data : null), error: loaded.error, reload };
};

export default usePolled;
