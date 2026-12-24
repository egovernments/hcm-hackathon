import { useState } from "react";
import { api } from "../api/client";
import { CheckFigures } from "./CheckFigures";
import type { BoundaryFound, Microplan, Place, Places as PlacesData } from "../api/types";
import { Chip, ErrorNote, Spinner, useAction, useLoad } from "../components/ui";
import { Working } from "../components/Working";
import { plural } from "../labels";
import { go } from "../route";

const OPEN = new Set(["suggested", "unmatched"]);
const DIFFERS: Record<string, string> = {
  number: "a different number",
  kind: "a different kind of place",
  words: "different words",
};

export function Places({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  const places = useLoad(() => api.allPlaces(plan.id), [plan.id]);
  const action = useAction();
  const [showDone, setShowDone] = useState(false);

  /** An answer of these routes holds only the first page of places: load them all again after it. */
  const apply = async (call: () => Promise<PlacesData>) => {
    const next = await action.run(call);
    if (!next) return;
    await places.reload();
    await onChange();
  };

  const build = async () => {
    const summary = await action.run(() => api.buildPlan(plan.id));
    if (summary) {
      await onChange();
      go({ page: "plan", id: plan.id, step: "plan" });
    }
  };

  if (places.error) return <ErrorNote error={places.error} />;
  if (!places.data) return <Spinner label="Loading places…" />;
  const p = places.data;
  const open = p.places.filter((x) => OPEN.has(x.status));
  const done = p.places.filter((x) => !OPEN.has(x.status));
  const current = open[0];
  const renamed = done.filter((x) => x.boundary_name && x.boundary_name !== x.name_in_file);
  const planBuilt = plan.status === "issue_review" || plan.status === "final";

  if (p.total === 0 || p.needs_matching) {
    return (
      <div className="c pad">
        <h2>{p.total === 0 ? "Match the places with HCM" : "Your files changed since the last match"}</h2>
        <p className="muted">
          We compare every health area and village in your files with HCM's list for {plan.boundary_name}.
        </p>
        <button className="b" disabled={action.busy} onClick={() => void apply(() => api.matchPlaces(plan.id))}>
          {action.busy ? "Matching…" : p.total === 0 ? "Match places" : "Match again"}
        </button>
        <ErrorNote error={action.error} />
      </div>
    );
  }

  return (
    <>
      <h1>
        {current
          ? `${plural(open.length, "place")} need${open.length === 1 ? "s" : ""} you`
          : "Every place is matched ✓"}
      </h1>
      <p className="lead">
        {p.counts.matched ?? 0} of {p.total} matched to HCM on their own.
        {renamed.length > 0 && ` ${plural(renamed.length, "name")} spelled differently in your files.`}
      </p>
      <ErrorNote error={action.error} />

      <div className="cols">
        <div className="main stack">
          {current && (
            <DecideCard
              key={current.id}
              place={current}
              index={1}
              of={open.length}
              plan={plan}
              busy={action.busy}
              onResolve={(code, note) => apply(() => api.resolvePlace(plan.id, current.id, code, note))}
            />
          )}

          {!current && !planBuilt && <CheckFigures plan={plan} onBuild={build} building={action.busy} />}

          {!current && planBuilt && (
            <div className="c pad">
              <p style={{ fontSize: 18 }}>
                <strong>{p.total - (p.counts.new_settlement ?? 0)}</strong> of {p.total} places are linked to HCM
                {p.counts.new_settlement ? `, ${plural(p.counts.new_settlement, "new place")} not in HCM yet` : ""}.
              </p>
              <button className="b" disabled={action.busy} onClick={() => void build()}>
                {action.busy ? "Building the plan…" : planBuilt ? "Build the plan again" : "Build my first plan"}
              </button>
              {action.busy && (
                <Working
                  title="Building the plan…"
                  detail="Every village and site is worked out, compared with the outside data and, if the server has them, with the buildings around each village. That can take up to a minute; you can stay on this page."
                />
              )}
            </div>
          )}

          <div className="c pad">
            <div className="row">
              <h3 className="grow flush">Matched places ({done.length})</h3>
              <button className="q" onClick={() => setShowDone(!showDone)}>
                {showDone ? "Hide" : "Show all"}
              </button>
            </div>
            {showDone && (
              <table className="t rise gap-above">
                <thead>
                  <tr>
                    <th>In your file</th>
                    <th>In HCM</th>
                    <th>How</th>
                  </tr>
                </thead>
                <tbody>
                  {done.map((x) => (
                    <DoneRow
                      key={x.id}
                      place={x}
                      busy={action.busy}
                      onUndo={() => apply(() => api.resolvePlace(plan.id, x.id, x.candidates[0]?.code ?? null))}
                    />
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
        <aside className="side stack">
          <LevelMap
            plan={plan}
            levelMap={p.level_map}
            busy={action.busy}
            onMatch={(map) => apply(() => api.matchPlaces(plan.id, map))}
          />
          <div className="c pad small">
            <strong>The map comes later.</strong> You see small maps with the questions, and the whole map in the final
            plan.
          </div>
        </aside>
      </div>
    </>
  );
}

function DecideCard(props: {
  place: Place;
  index: number;
  of: number;
  plan: Microplan;
  busy: boolean;
  onResolve: (code: string | null, note?: string) => Promise<void>;
}) {
  const { place } = props;
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<BoundaryFound[] | null>(null);
  const search = useAction();
  const best = place.candidates[0];
  const kind = place.level === "health_area" ? "health area" : "village";

  const runSearch = async () => {
    const result = await search.run(() => api.searchBoundaries(props.plan.id, place.level, query));
    if (result) setFound(result);
  };

  return (
    <div className="c pad rise">
      <p className="muted" style={{ fontWeight: 600, margin: "0 0 6px" }}>
        {props.index} of {props.of}
      </p>
      <h2>{place.name_in_file}</h2>
      <p>
        {place.parent_name ? `${place.parent_name} · ` : ""}
        {plural(place.row_count, "row")} in your files
      </p>
      <p>
        {best ? (
          <>
            This {kind} is not in HCM's list under this name. Closest: <strong>{best.name}</strong> (
            {Math.round(best.score)}% similar
            {best.differs ? `, ${DIFFERS[best.differs]}` : ""}).
          </>
        ) : (
          <>
            <strong>HCM has no {kind} with a name like this.</strong> Is it a new {kind}? If HCM knows it by another
            name, search for that name below.
          </>
        )}
      </p>
      <div className="stack" style={{ gap: 10 }}>
        {place.candidates.slice(0, 3).map((c) => (
          <button key={c.code} className="s block" disabled={props.busy} onClick={() => void props.onResolve(c.code)}>
            It’s {c.name}{" "}
            <span className="muted small">
              · {c.under} · {Math.round(c.score)}%
            </span>
          </button>
        ))}
        <button
          className={best ? "s block" : "b block"}
          disabled={props.busy}
          onClick={() => void props.onResolve(null, `New ${kind}, not in HCM yet`)}
        >
          {best ? `It’s a new ${kind}, not in the list` : `Yes, it is a new ${kind}: keep it in the plan`}
        </button>
      </div>
      <div className="row" style={{ marginTop: 18 }}>
        <input
          className="i grow"
          style={{ flex: "1 1 200px" }}
          placeholder={`Search HCM ${kind}s by name or code`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && query && void runSearch()}
        />
        <button className="s" disabled={!query || search.busy} onClick={() => void runSearch()}>
          Search
        </button>
      </div>
      <ErrorNote error={search.error} />
      {found && (
        <div className="stack" style={{ gap: 8, marginTop: 10 }}>
          {found.length === 0 && <p className="muted">Nothing found.</p>}
          {found.map((f) => (
            <button key={f.code} className="s block" disabled={props.busy} onClick={() => void props.onResolve(f.code)}>
              {f.name}{" "}
              <span className="muted small">
                · {f.under} · {f.code}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function DoneRow({ place, busy, onUndo }: { place: Place; busy: boolean; onUndo: () => Promise<void> }) {
  const how: Record<string, [string, "green" | "blue" | "amber"]> = {
    matched: ["Matched", "green"],
    user_matched: ["You picked", "blue"],
    new_settlement: ["Not in HCM", "amber"],
  };
  const [text, tone] = how[place.status] ?? [place.status, "green"];
  const spelled = place.boundary_name && place.boundary_name !== place.name_in_file;
  return (
    <tr>
      <td>
        {place.name_in_file}
        <div className="muted small">{place.level === "health_area" ? "Health area" : place.parent_name}</div>
      </td>
      <td>
        {place.boundary_name ?? "—"}
        {spelled && <div className="muted small">spelled differently</div>}
      </td>
      <td>
        <Chip tone={tone}>{text}</Chip>
        {place.status === "new_settlement" && place.candidates[0] && (
          <button className="q small" disabled={busy} onClick={() => void onUndo()}>
            It’s {place.candidates[0].name} after all
          </button>
        )}
      </td>
    </tr>
  );
}

function LevelMap(props: {
  plan: Microplan;
  levelMap: Record<string, string> | null;
  busy: boolean;
  onMatch: (map: { health_area?: string; settlement?: string }) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const types = useLoad(() => (open ? api.boundaryTypes(props.plan.id) : Promise.resolve([])), [open, props.plan.id]);
  const [ha, setHa] = useState(props.levelMap?.health_area ?? "");
  const [village, setVillage] = useState(props.levelMap?.settlement ?? "");
  return (
    <div className="c pad small">
      <strong>HCM levels</strong>
      <p className="muted" style={{ margin: "4px 0 0" }}>
        Health area = {props.levelMap?.health_area ?? "?"}, village = {props.levelMap?.settlement ?? "?"}
      </p>
      <button className="q" onClick={() => setOpen(!open)}>
        {open ? "Close" : "Wrong level? Change it"}
      </button>
      {open && types.data && (
        <div className="stack rise tight">
          {[
            ["Health area", ha, setHa],
            ["Village", village, setVillage],
          ].map(([label, value, set]) => (
            <label key={label as string} className="f" style={{ marginBottom: 0 }}>
              {label as string}
              <select
                className="i"
                value={value as string}
                onChange={(e) => (set as (v: string) => void)(e.target.value)}
              >
                {types.data?.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
          ))}
          <button
            className="s"
            disabled={props.busy}
            onClick={() => void props.onMatch({ health_area: ha, settlement: village })}
          >
            Match again with these levels
          </button>
        </div>
      )}
    </div>
  );
}
