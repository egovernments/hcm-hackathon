// The picture that fits the rule: a map, a bar, a timeline or the matching records. Drawn only from the flag's evidence; the
// raw numbers stay available under "All the numbers", also for a rule this app does not know.
import { useMemo } from "react";
import type { FlagDetail } from "../api/types";
import { HourlyChart } from "../components/charts";
import { type MapPoint } from "../components/FlagMap";
import { RouteMap } from "../components/RouteMap";
import { duplicateDeliveries } from "../lib/evidence";
import { clock, duration, num } from "../lib/format";

const toMinutes = (hhmm: unknown): number | null => {
  const m = typeof hhmm === "string" ? /^(\d\d):(\d\d)$/.exec(hhmm) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

function Load({ e }: { e: Record<string, unknown> }) {
  const n = (k: string) => (typeof e[k] === "number" ? Math.max(0, e[k] as number) : 0);
  const parts = [
    { key: "given", n: n("delivered"), text: "delivered" },
    { key: "handed", n: n("returned"), text: "returned" },
    { key: "gone", n: n("unaccounted"), text: "unaccounted for" },
  ];
  const text = parts.map((p) => `${num(p.n)} ${p.text}`).join(", ");
  return (
    <>
      <div className="stackbar" role="img" aria-label={`${num(n("issued"))} units issued: ${text}`}>
        {parts.map((p) => p.n > 0 && <i key={p.key} className={p.key} style={{ flexGrow: p.n }} />)}
      </div>
      <div className="legendrow" aria-hidden="true">
        {parts.map((p) => (
          <span key={p.key}>
            <i className={`swatch ${p.key}`} />
            {num(p.n)} {p.text}
          </span>
        ))}
      </div>
    </>
  );
}

function Coverage({ e }: { e: Record<string, unknown> }) {
  const got = Math.min(100, Number(e["visited_pct"]) || 0);
  const min = Math.min(100, Number(e["expected_min_pct"]) || 0);
  return (
    <div
      className="target"
      role="img"
      aria-label={`${num(got, 1)}% visited, at least ${num(min, 1)}% expected by ${String(e["checkpoint"])}`}
    >
      <span className="want" style={{ left: `${min}%` }} data-side={min > 70 ? "left" : "right"}>
        {num(min, 1)}% expected
      </span>
      <span className="track">
        <i style={{ width: `${got}%` }} />
        <b style={{ left: `${min}%` }} />
      </span>
      <span className="got">
        {num(e["visited"])} of {num(e["assigned"])} visited ({num(got, 1)}%)
      </span>
    </div>
  );
}

function SyncGap({ e, shift }: { e: Record<string, unknown>; shift: [number, number] }) {
  const from = toMinutes(clock(shift[0]));
  const to = toMinutes(clock(shift[1]));
  const last = toMinutes(e["last_sync"]);
  const back = toMinutes(e["resumed"]);
  if (from === null || to === null || last === null || to <= from) return null;
  const at = (m: number) => Math.max(0, Math.min(100, ((m - from) / (to - from)) * 100));
  const start = at(last);
  const end = back === null ? 100 : at(back);
  const gap = typeof e["gap_minutes"] === "number" ? duration(e["gap_minutes"]) : null;
  return (
    <div
      className="timeline"
      role="img"
      aria-label={`No sync from ${String(e["last_sync"])}${back === null ? ", still going on" : ` to ${String(e["resumed"])}`}`}
    >
      <span className="track">
        <i style={{ left: 0, width: `${start}%` }} />
        <em style={{ left: `${start}%`, width: `${end - start}%` }}>{gap ? `No sync for ${gap}` : "No sync"}</em>
        {back !== null && <i style={{ left: `${end}%`, width: `${100 - end}%` }} />}
      </span>
      <span className="ticks">
        <span style={{ left: `${start}%` }}>{String(e["last_sync"])}</span>
        {back !== null && <span style={{ left: `${end}%` }}>{String(e["resumed"])}</span>}
      </span>
      <span className="ends muted small">
        <span>Day starts {clock(shift[0])}</span>
        <span>Day ends {clock(shift[1])}</span>
      </span>
    </div>
  );
}

function Duplicates({ e }: { e: Record<string, unknown> }) {
  return (
    <div className="records">
      {duplicateDeliveries(e).map((d, i) => (
        <div key={i}>
          <b>{d.worker ?? "Unknown worker"}</b>
          <span>Recorded at {d.time ?? "an unknown time"}</span>
          <span>Household {d.household ?? "unknown"}</span>
        </div>
      ))}
      {e["cross_team_match"] === true && (
        <div className="hidden-record">
          <b>Another team&apos;s record</b>
          <span className="muted">Hidden from you. The campaign manager can see both records.</span>
        </div>
      )}
    </div>
  );
}

export function EvidencePicture({ d, shift }: { d: FlagDetail; shift: [number, number] }) {
  const e = d.flag.evidence;
  const rule = d.flag.rule_id;
  const points = useMemo<MapPoint[]>(() => {
    const raw = (Array.isArray(e["points"]) ? e["points"] : []) as { lat?: number; lon?: number; ts?: number }[];
    return raw
      .filter((p) => typeof p.lat === "number" && typeof p.lon === "number")
      .map((p) => ({
        lat: p.lat as number,
        lon: p.lon as number,
        ts: p.ts,
        label: p.ts ? `Recorded ${clock(p.ts)}` : "Recorded here",
      }));
  }, [e]);
  const w = d.worker;
  const area = useMemo(
    () => ({
      lat: w.area_lat ?? w.lat,
      lon: w.area_lon ?? w.lon,
      radius_m: w.area_radius_m ?? w.radius_m,
    }),
    [w],
  );

  switch (rule) {
    case "GEOFENCE":
      return (
        <>
          <p className="muted cap">
            The flagged deliveries (red) compared with the assigned area (green circle).
            {d.route.length > 1 &&
              " Small blue dots show where the phone was. A blue line with arrows is a trip outside the area."}
          </p>
          <RouteMap
            points={points}
            area={area}
            route={d.route}
            height={320}
            label={`Map of the assigned area of ${w.id} and the flagged deliveries`}
          />
        </>
      );
    case "COVERAGE_GAP":
      return (
        <>
          <p className="muted cap">
            Households {w.id} had visited by {String(e["checkpoint"])}, against the expected minimum.
          </p>
          <Coverage e={e} />
          {d.households.some((h) => typeof h.visited === "boolean") && (
            <>
              <p className="muted cap gap-above">
                Assigned households now: red ones have no delivery yet (
                {num(d.households.filter((h) => h.visited === false).length)} of {num(d.households.length)}).
                {d.route.length > 1 && " Small blue dots show where the phone was."}
              </p>
              <RouteMap
                area={area}
                route={d.route}
                households={d.households}
                showUnvisited
                height={320}
                label={`Map of the households assigned to ${w.id} and which are not visited yet`}
              />
            </>
          )}
        </>
      );
    case "LOAD_MISMATCH":
      return (
        <>
          <p className="muted cap">
            Where the {num(e["issued"])} units issued to {w.id} went.
          </p>
          <Load e={e} />
        </>
      );
    case "DOWN_SYNC":
      return (
        <>
          <p className="muted cap">When the phone of {w.id} was in contact with the server.</p>
          <SyncGap e={e} shift={shift} />
        </>
      );
    case "DUPLICATE_BENEFICIARY":
      return (
        <>
          <p className="muted cap">The records that carry the same child ID.</p>
          <Duplicates e={e} />
        </>
      );
    case "RATE": {
      const at = toMinutes(e["minute"]);
      return (
        <>
          <p className="muted cap">Deliveries {w.id} recorded in each hour of the day.</p>
          <HourlyChart data={d.hourly} hot={(h) => at !== null && h === Math.floor(at / 60)} />
        </>
      );
    }
    case "ODD_HOURS": {
      const window = Array.isArray(e["window"]) ? e["window"] : [];
      const from = toMinutes(window[0]) ?? 0;
      const to = toMinutes(window[1]) ?? 1440;
      return (
        <>
          <p className="muted cap">Deliveries {w.id} recorded in each hour of the day.</p>
          <HourlyChart data={d.hourly} hot={(h) => h * 60 + 59 < from || h * 60 >= to} />
        </>
      );
    }
    default:
      return null;
  }
}
