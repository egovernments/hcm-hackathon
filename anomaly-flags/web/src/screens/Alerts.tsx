import { useEffect, useState } from "react";
import { api } from "../api/client";
import { Chip, Empty, ErrorNote, Skeleton, useLoad } from "../components/ui";
import { clock } from "../lib/format";
import { CHANNEL, DELIVERY } from "../labels";
import { useSession } from "../session";

export function Alerts() {
  const { user } = useSession();
  const [tick, setTick] = useState(0);
  const [channel, setChannel] = useState("");
  const q = useLoad(() => api.outbox(), [], tick);
  useEffect(() => {
    const t = window.setInterval(() => document.visibilityState !== "hidden" && setTick((n) => n + 1), 5000);
    return () => window.clearInterval(t);
  }, []);
  const rows = (q.data ?? []).filter((r) => !channel || r.channel === channel);
  const channels = [...new Set((q.data ?? []).map((r) => r.channel))];
  return (
    <>
      <div className="row between spaced">
        <h1 className="flush">Alerts sent</h1>
        <span className="muted">The messages sent to you about new flags (latest 60).</span>
      </div>
      <ErrorNote error={q.error} onRetry={() => void q.reload()} />
      {q.loading && !q.data && (
        <div className="c pad">
          <Skeleton lines={4} />
        </div>
      )}
      {q.data && q.data.length === 0 && (
        <Empty title="No alerts for you">
          {user?.role === "manager"
            ? "Alerts go to the supervisor responsible for each flag, so the manager's list is normally empty. Sign in as a supervisor to see them."
            : "You will see a message here whenever a flag is raised for your team."}
        </Empty>
      )}
      {channels.length > 1 && (
        <div className="seg spaced" role="group" aria-label="Channel">
          <button className={channel === "" ? "on" : ""} aria-pressed={channel === ""} onClick={() => setChannel("")}>
            All
          </button>
          {channels.map((c) => (
            <button
              key={c}
              className={channel === c ? "on" : ""}
              aria-pressed={channel === c}
              onClick={() => setChannel(c)}
            >
              {CHANNEL[c] ?? c}
            </button>
          ))}
        </div>
      )}
      <ul className="msgs">
        {rows.map((r) => {
          const s = DELIVERY[r.status] ?? { text: r.status, tone: "grey" as const };
          return (
            <li key={r.id} className="c pad msg">
              <div className="row between">
                <span className="row tight">
                  <Chip tone="blue">{CHANNEL[r.channel] ?? r.channel}</Chip>
                  <Chip tone={s.tone} title={r.detail ?? undefined}>
                    {s.text}
                  </Chip>
                </span>
                <span className="muted small">{clock(r.ts_sim)} replay time</span>
              </div>
              <p className="flush">{r.body}</p>
              <a href={`#/flags/${r.flag_id}`}>Open flag #{r.flag_id}</a>
            </li>
          );
        })}
      </ul>
    </>
  );
}
