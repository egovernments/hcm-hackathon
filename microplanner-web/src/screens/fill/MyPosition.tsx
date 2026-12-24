import { useEffect, useRef, useState } from "react";
import { formatNumber } from "../../labels";

const WAIT_MS = 20_000; // a phone needs a moment to find the satellites
const NOT_EXACT_METRES = 500; // then it is the place of a cell tower and not of the village
const DIGITS = 6; // about 10 cm

const WHY: Record<number, string> = {
  1: "This page may not know where you are. Allow it in your browser, or type the position.",
  2: "Your phone can't find its position here. Go outside and try again, or type it.",
  3: "It takes too long. Go outside and try again, or type it.",
};

/** Fills in where the phone is now. Asked only with a click, and only the position goes into the answer. */
export function MyPosition({
  about,
  onPosition,
}: {
  about: string;
  onPosition: (latitude: number, longitude: number) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; isProblem: boolean } | null>(null);
  // The answer comes seconds later. Until then more may be typed, or the page may show something else: use the newest
  // `onPosition`, and none once this is gone.
  const latest = useRef<typeof onPosition | null>(null);
  useEffect(() => {
    latest.current = onPosition;
  }, [onPosition]);
  useEffect(
    () => () => {
      latest.current = null;
    },
    [],
  );
  // Browsers give the position only to pages with https (or on this computer).
  if (!window.isSecureContext || !("geolocation" in navigator)) return null;

  const find = () => {
    setBusy(true);
    setNote(null);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setBusy(false);
        if (coords.accuracy > NOT_EXACT_METRES)
          return setNote({
            text: `Only known to ${formatNumber(coords.accuracy)} m. Go outside and try again.`,
            isProblem: true,
          });
        latest.current?.(Number(coords.latitude.toFixed(DIGITS)), Number(coords.longitude.toFixed(DIGITS)));
        setNote({ text: `Found, to about ${formatNumber(Math.ceil(coords.accuracy))} m.`, isProblem: false });
      },
      (error) => {
        setBusy(false);
        setNote({ text: WHY[error.code] ?? WHY[2] ?? "", isProblem: true });
      },
      { enableHighAccuracy: true, timeout: WAIT_MS, maximumAge: 0 },
    );
  };
  return (
    <div className="my-position">
      <button type="button" className="s" disabled={busy} aria-label={`Use my position for ${about}`} onClick={find}>
        {busy ? "Looking for you…" : "Use my position"}
      </button>
      <span role="status" className={note?.isProblem ? "problem" : "muted small block"}>
        {note?.text ?? "Only when you are in the village."}
      </span>
    </div>
  );
}
