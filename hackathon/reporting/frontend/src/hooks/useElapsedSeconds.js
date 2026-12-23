import { useEffect, useState } from "react";

/** Whole seconds since the component appeared. */
const useElapsedSeconds = () => {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.round((Date.now() - started) / 1000)), 500);
    return () => clearInterval(timer);
  }, []);
  return seconds;
};

export default useElapsedSeconds;
