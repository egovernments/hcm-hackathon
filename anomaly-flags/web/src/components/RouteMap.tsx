// The map of one flag with the worker's day: where the phone was, the trips outside the area, and a player to follow the day.
import { useEffect, useState } from "react";
import { clock } from "../lib/format";
import { FlagMap, type FlagMapProps } from "./FlagMap";

const STEP_MS = 150;

export function RouteMap(props: FlagMapProps & { route: NonNullable<FlagMapProps["route"]> }) {
  const last = props.route.length - 1;
  const [at, setAt] = useState<number | null>(null); // null: the whole day
  const [playing, setPlaying] = useState(false);
  const now = at === null ? null : Math.min(at, last);

  useEffect(() => {
    if (!playing) return;
    const t = window.setInterval(() => setAt((i) => Math.min((i ?? -1) + 1, last)), STEP_MS);
    return () => window.clearInterval(t);
  }, [playing, last]);
  useEffect(() => {
    if (playing && now === last) setPlaying(false);
  }, [playing, now, last]);

  if (last < 1) return <FlagMap {...props} />;
  const time = clock(props.route[now ?? last]?.ts);
  return (
    <>
      <FlagMap {...props} at={now} />
      <div className="player">
        <button
          type="button"
          className="s"
          onClick={() => {
            if (!playing && (now === null || now === last)) setAt(0);
            setPlaying(!playing);
          }}
        >
          {playing ? "Pause" : now === null || now === last ? "Play the day" : "Continue"}
        </button>
        <input
          type="range"
          min={0}
          max={last}
          value={now ?? last}
          aria-label="Time of day"
          aria-valuetext={now === null ? "Whole day" : time}
          onChange={(e) => {
            setPlaying(false);
            setAt(Number(e.target.value));
          }}
        />
        <span className="when">{now === null ? "Whole day" : time}</span>
        {now !== null && !playing && (
          <button type="button" className="s" onClick={() => setAt(null)}>
            Whole day
          </button>
        )}
      </div>
    </>
  );
}
