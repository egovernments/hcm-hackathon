import { useEffect, useState } from "react";
import { todayDay } from "./dates";

const EVERY = 60_000;

/** Today's day number, kept right on a page that stays open past midnight or is opened again the next day. */
export const useToday = () => {
  const [today, setToday] = useState(() => todayDay());
  useEffect(() => {
    const check = () => setToday(todayDay());
    const timer = setInterval(check, EVERY);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return today;
};
