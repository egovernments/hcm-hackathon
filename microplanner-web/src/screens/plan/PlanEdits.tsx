// Changes to the shape of the plan (L5, L7): add a village or a site, move a village to another site, say where a
// place is, remove what a user added. Every change needs a reason; the server logs it and recalculates the sites
// it touches.

import { useState } from "react";
import { api } from "../../api/client";
import type { EarlierPlace, Location } from "../../api/types";
import { PositionFields, type PositionText } from "./PositionFields";
import { ChangePreview, PREVIEW_REASON } from "../../components/ChangePreview";
import { ReasonForm } from "../../components/ReasonForm";
import { ErrorNote, Spinner, useAction, useLoad } from "../../components/ui";
import { earlierPlaceTarget, sortForSite } from "../../lib/earlier";
import { parseCount, parsePosition } from "../../lib/parse";

type Changed = (what: string) => Promise<void>;

const NO_POSITION: PositionText = { lat: "", lon: "" };

function positionText(place: Location): PositionText {
  return { lat: place.latitude?.toString() ?? "", lon: place.longitude?.toString() ?? "" };
}

/** "Add a village the files missed" and "Add a site", in one card. */
export function AddPlace({
  planId,
  areas,
  sites,
  villages,
  onChanged,
}: {
  planId: string;
  areas: Location[];
  sites: Location[];
  villages: Location[];
  onChanged: Changed;
}) {
  const [kind, setKind] = useState<"settlement" | "site" | null>(null);
  if (!kind) {
    return (
      <div className="c pad">
        <h3 className="flush">Something missing?</h3>
        <p className="muted small sub">
          A village the files left out, or a new site closer to some villages. It stays when the plan is built again.
        </p>
        <div className="row">
          <button className="s" onClick={() => setKind("settlement")}>
            Add a village
          </button>
          <button className="s" onClick={() => setKind("site")}>
            Add a site
          </button>
        </div>
      </div>
    );
  }
  return (
    <AddPlaceForm
      kind={kind}
      planId={planId}
      areas={areas}
      sites={sites}
      villages={villages}
      onClose={() => setKind(null)}
      onAdded={async (what) => {
        setKind(null);
        await onChanged(what);
      }}
    />
  );
}

function AddPlaceForm({
  kind,
  planId,
  areas,
  sites,
  villages,
  onClose,
  onAdded,
}: {
  kind: "settlement" | "site";
  planId: string;
  areas: Location[];
  sites: Location[];
  villages: Location[];
  onClose: () => void;
  onAdded: Changed;
}) {
  const [name, setName] = useState("");
  const [area, setArea] = useState(areas[0]?.id ?? "");
  const [site, setSite] = useState("");
  const [people, setPeople] = useState("");
  const [code, setCode] = useState("");
  const [position, setPosition] = useState(NO_POSITION);
  const [standsIn, setStandsIn] = useState("");
  const [camp, setCamp] = useState(false);
  const action = useAction();

  const isSite = kind === "site";
  const areaVillages = villages.filter((v) => v.parent_id === area);
  const areaSites = sites.filter((s) => s.parent_id === area);
  const where = isSite && standsIn ? null : parsePosition(position.lat, position.lon);
  const population = parseCount(people);
  const ready =
    name.trim() !== "" && area !== "" && where !== "invalid" && (isSite || (site !== "" && population !== null));

  const save = async (reason: string) => {
    if (!ready) return;
    const base = { name: name.trim(), health_area_id: area, reason, ...(where ?? {}) };
    const added = isSite
      ? await action.run(() => api.addSite(planId, { ...base, located_in_id: standsIn || null, is_temporary: camp }))
      : await action.run(() =>
          api.addSettlement(planId, {
            ...base,
            served_by_id: site,
            population: population ?? 0,
            boundary_code: code.trim() || null,
          }),
        );
    if (added) await onAdded(isSite ? `Added the site ${added.name}` : `Added ${added.name} (${population} people)`);
  };

  return (
    <div className="c pad">
      <h3 className="sub">{isSite ? "Add a site" : "Add a village"}</h3>
      <ReasonForm
        submitLabel={isSite ? "Add the site" : "Add the village"}
        placeholder={
          isSite
            ? "Why? e.g. some villages are too far from their site"
            : "Why? e.g. covered last campaign, missing in the file"
        }
        disabled={!ready}
        busy={action.busy}
        error={action.error}
        onSubmit={save}
        onCancel={onClose}
      >
        <label className="small">
          Name
          <input className="i" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
        </label>
        <label className="small">
          Health area
          <select
            className="i"
            value={area}
            onChange={(e) => {
              setArea(e.target.value);
              setSite("");
              setStandsIn("");
            }}
          >
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        {!isSite && (
          <>
            <label className="small">
              Served by
              <select className="i" value={site} onChange={(e) => setSite(e.target.value)}>
                <option value="">Choose a site…</option>
                {areaSites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            {areaSites.length === 0 && (
              <span className="muted small">This health area has no site yet. Add a site first.</span>
            )}
            <label className="small">
              People
              <input className="i" inputMode="numeric" value={people} onChange={(e) => setPeople(e.target.value)} />
            </label>
            <label className="small">
              HCM boundary code (optional)
              <input
                className="i"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Leave empty if HCM does not have it"
              />
            </label>
          </>
        )}
        {isSite && (
          <>
            <StandsIn
              villages={areaVillages}
              value={standsIn}
              onChange={setStandsIn}
              empty="Not in a village of the plan (give a position below, or none)"
            />
            <CampBox checked={camp} onChange={setCamp} />
          </>
        )}
        {!(isSite && standsIn) && <PositionFields optional mapOpen value={position} onChange={setPosition} />}
      </ReasonForm>
    </div>
  );
}

function StandsIn({
  villages,
  value,
  onChange,
  empty,
}: {
  villages: Location[];
  value: string;
  onChange: (id: string) => void;
  empty: string;
}) {
  return (
    <label className="small">
      Stands in
      <select className="i" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{empty}</option>
        {villages.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function CampBox({ checked, onChange }: { checked: boolean; onChange: (camp: boolean) => void }) {
  return (
    <label className="row tight small">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> A camp for this campaign
      only (not a health centre)
    </label>
  );
}

/** Under a village row: say where it is, move it to another site of its health area, or remove it if a user added it. */
export function VillageActions({
  planId,
  village,
  sites,
  onChanged,
}: {
  planId: string;
  village: Location;
  sites: Location[];
  onChanged: Changed;
}) {
  const [mode, setMode] = useState<"move" | "remove" | "place" | null>(null);
  const [site, setSite] = useState("");
  const [position, setPosition] = useState(() => positionText(village));
  const action = useAction();
  const others = sites.filter((s) => s.parent_id === village.parent_id && s.id !== village.served_by_id);
  const where = parsePosition(position.lat, position.lon);

  const finish = async (what: string) => {
    setMode(null);
    setSite("");
    await onChanged(what);
  };

  const submit = async (reason: string) => {
    if (mode === "move") {
      const ok = await action.run(() => api.moveSettlement(planId, village.id, site, reason));
      if (ok) await finish(`Moved ${village.name} to ${others.find((s) => s.id === site)?.name ?? "another site"}`);
    } else if (mode === "place" && where && where !== "invalid") {
      const ok = await action.run(() => api.setPosition(planId, village.id, { ...where, reason }));
      if (ok) await finish(`Put ${village.name} on the map`);
    } else if (mode === "remove") {
      const ok = await action.run(() => api.removePlace(planId, village.id, reason));
      if (ok !== undefined) await finish(`Removed ${village.name}`);
    }
  };

  if (!mode) {
    return (
      <span className="row tight village-actions">
        <button className="q small" onClick={() => setMode("place")}>
          {village.latitude === null ? "Place" : "Re-place"}
        </button>
        {others.length > 0 && (
          <button className="q small" onClick={() => setMode("move")}>
            Move
          </button>
        )}
        {village.added_by && (
          <button className="q small" onClick={() => setMode("remove")}>
            Remove
          </button>
        )}
      </span>
    );
  }
  const label = { move: "Move", place: "Save the place", remove: "Remove" }[mode];
  const ready = mode === "move" ? site !== "" : mode === "place" ? where !== null && where !== "invalid" : true;
  return (
    <div className="village-form">
      <ReasonForm
        submitLabel={label}
        disabled={!ready}
        busy={action.busy}
        error={action.error}
        onSubmit={submit}
        onCancel={() => setMode(null)}
      >
        {mode === "move" && (
          <select className="i" value={site} aria-label="Move to" onChange={(e) => setSite(e.target.value)}>
            <option value="">Move to…</option>
            {others.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        {mode === "move" && (
          <ChangePreview
            what={site}
            load={site ? async () => (await api.previewMove(planId, village.id, site, PREVIEW_REASON)).totals : null}
          />
        )}
        {mode === "place" && <PositionFields mapOpen value={position} onChange={setPosition} />}
      </ReasonForm>
    </div>
  );
}

/** A site a user added that serves nobody can go again. */
export function RemoveSite({ planId, site, onChanged }: { planId: string; site: Location; onChanged: Changed }) {
  const [open, setOpen] = useState(false);
  const action = useAction();
  if (!open) {
    return (
      <button className="q small" onClick={() => setOpen(true)}>
        Remove this site
      </button>
    );
  }
  return (
    <ReasonForm
      submitLabel="Remove"
      busy={action.busy}
      error={action.error}
      onCancel={() => setOpen(false)}
      onSubmit={async (reason) => {
        const ok = await action.run(() => api.removePlace(planId, site.id, reason));
        if (ok !== undefined) await onChanged(`Removed the site ${site.name}`);
      }}
    />
  );
}

/** Where a site is: the village it stands in, or a position; and whether it is a camp. */
export function SitePlace({
  planId,
  site,
  villages,
  areaCode = null,
  onChanged,
}: {
  planId: string;
  site: Location;
  villages: Location[];
  /** The HCM code of the site's health area: its earlier places come first. */
  areaCode?: string | null;
  onChanged: Changed;
}) {
  const [open, setOpen] = useState(false);
  const [earlier, setEarlier] = useState(false);
  const [picked, setPicked] = useState<EarlierPlace | null>(null);
  const [standsIn, setStandsIn] = useState(site.located_in_id ?? "");
  const [position, setPosition] = useState(() => (site.located_in_id ? NO_POSITION : positionText(site)));
  const [camp, setCamp] = useState(site.is_temporary);
  const action = useAction();
  const areaVillages = villages.filter((v) => v.parent_id === site.parent_id);
  const where = parsePosition(position.lat, position.lon);
  const ready = standsIn !== "" || (where !== null && where !== "invalid");
  const standsInName = villages.find((v) => v.id === site.located_in_id)?.name;

  const save = async (reason: string) => {
    const body = standsIn
      ? { located_in_id: standsIn, is_temporary: camp, reason }
      : { ...(where && where !== "invalid" ? where : {}), is_temporary: camp, reason };
    const ok = await action.run(() => api.setPosition(planId, site.id, body));
    if (!ok) return;
    setOpen(false);
    await onChanged(`Said where ${site.name} is`);
  };

  if (!open) {
    return (
      <span className="small">
        {standsInName ? (
          <>Stands in {standsInName}</>
        ) : site.latitude !== null ? (
          <>On the map</>
        ) : (
          <span className="muted">Place not known</span>
        )}{" "}
        <button className="q small" onClick={() => setOpen(true)}>
          Where is it?
        </button>
      </span>
    );
  }
  return (
    <div className="site-place">
      <ReasonForm
        key={picked?.code ?? "own"} // a fresh reason when an earlier place is chosen
        submitLabel="Save"
        placeholder="Why? e.g. the health centre stands in Kalgoa 1"
        defaultReason={picked ? "Same place as in an earlier campaign" : ""}
        disabled={!ready}
        busy={action.busy}
        error={action.error}
        onSubmit={save}
        onCancel={() => setOpen(false)}
      >
        {!earlier && (
          <button type="button" className="q small" onClick={() => setEarlier(true)}>
            Choose from earlier campaigns
          </button>
        )}
        {earlier && (
          <EarlierPlaces
            planId={planId}
            site={site}
            villages={villages}
            areaCode={areaCode}
            onPick={(place) => {
              const target = earlierPlaceTarget(place, villages);
              if (!target) return;
              setPicked(place);
              setCamp(!place.is_permanent);
              if ("located_in_id" in target) {
                setStandsIn(target.located_in_id);
                setPosition(NO_POSITION);
              } else {
                setStandsIn("");
                setPosition({ lat: String(target.latitude), lon: String(target.longitude) });
              }
              setEarlier(false);
            }}
            onClose={() => setEarlier(false)}
          />
        )}
        {picked && (
          <p className="small flush">
            Chosen: <strong>{picked.name}</strong>
            {picked.type && <span className="muted"> · {picked.type}</span>}
          </p>
        )}
        <StandsIn
          villages={areaVillages}
          value={standsIn}
          onChange={setStandsIn}
          empty="Not in a village of the plan: give its position"
        />
        {!standsIn && <PositionFields mapOpen value={position} onChange={setPosition} />}
        <CampBox checked={camp} onChange={setCamp} />
      </ReasonForm>
    </div>
  );
}

/** HCM's facilities of the area, where sites stood in earlier campaigns. */
function EarlierPlaces({
  planId,
  site,
  villages,
  areaCode,
  onPick,
  onClose,
}: {
  planId: string;
  site: Location;
  villages: Location[];
  areaCode: string | null;
  onPick: (place: EarlierPlace) => void;
  onClose: () => void;
}) {
  const places = useLoad(() => api.earlierPlaces(planId), [planId]);
  if (places.error) return <ErrorNote error={places.error} />;
  if (!places.data) return <Spinner label="Loading the earlier places…" />;
  const list = sortForSite(places.data, site, areaCode);
  return (
    <div className="stack tight">
      {list.length === 0 && <p className="muted small flush">HCM has no earlier places for this area.</p>}
      {list.length > 0 && (
        <ul className="area-results" aria-label="Earlier places">
          {list.map((place) => {
            const usable = earlierPlaceTarget(place, villages) !== null;
            return (
              <li key={place.code}>
                <button
                  type="button"
                  className="area-result"
                  disabled={!usable}
                  title={usable ? undefined : "Neither its position nor its village is known"}
                  onClick={() => onPick(place)}
                >
                  <strong>{place.name}</strong>
                  {place.type && <> · {place.type}</>}
                  <span className="muted">
                    {" "}
                    · {place.health_area ?? place.boundary_code}
                    {place.village && <> · {place.village}</>}
                  </span>
                  <span className="muted small block">
                    {place.latitude !== null
                      ? "Exact position"
                      : usable
                        ? "Only its village is known"
                        : "Place unknown"}
                    {place.is_permanent ? "" : " · a camp"}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" className="q small" onClick={onClose}>
        Close the list
      </button>
    </div>
  );
}
