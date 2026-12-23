// Changes to the shape of the plan (L5): add a village or a site, move a village to another site, remove what a
// user added. Every change needs a reason; the server logs it and recalculates the sites it touches.

import { useState } from "react";
import { api } from "../api/client";
import type { Location } from "../api/types";
import { ErrorNote, useAction } from "../components/ui";

type Changed = (what: string) => Promise<void>;

function toNumber(text: string): number | null {
  if (text.trim() === "") return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/** Optional position. Both or neither. */
function Position({ lat, lon, onLat, onLon }: { lat: string; lon: string; onLat: (v: string) => void; onLon: (v: string) => void }) {
  return (
    <div className="row" style={{ gap: 8 }}>
      <label className="grow small">
        Latitude (optional)
        <input className="i" inputMode="decimal" value={lat} onChange={(e) => onLat(e.target.value)} placeholder="10.1" />
      </label>
      <label className="grow small">
        Longitude (optional)
        <input className="i" inputMode="decimal" value={lon} onChange={(e) => onLon(e.target.value)} placeholder="15.2" />
      </label>
    </div>
  );
}

function positionOf(lat: string, lon: string): { latitude: number; longitude: number } | null | "half" {
  const a = toNumber(lat);
  const b = toNumber(lon);
  if (a === null && b === null) return null;
  if (a === null || b === null) return "half";
  return { latitude: a, longitude: b };
}

/** "Add a village the files missed" and "Add a site", in one card. */
export function AddPlace({ planId, areas, sites, villages, onChanged }: { planId: string; areas: Location[]; sites: Location[]; villages: Location[]; onChanged: Changed }) {
  const [kind, setKind] = useState<"settlement" | "site" | null>(null);
  const [name, setName] = useState("");
  const [area, setArea] = useState(areas[0]?.id ?? "");
  const [site, setSite] = useState("");
  const [people, setPeople] = useState("");
  const [code, setCode] = useState("");
  const [lat, setLat] = useState("");
  const [lon, setLon] = useState("");
  const [reason, setReason] = useState("");
  const [standsIn, setStandsIn] = useState("");
  const [camp, setCamp] = useState(false);
  const action = useAction();

  const areaVillages = villages.filter((v) => v.parent_id === area);
  const areaSites = sites.filter((s) => s.parent_id === area);
  const position = positionOf(lat, lon);
  const population = toNumber(people);
  const ready =
    name.trim() !== "" &&
    area !== "" &&
    reason.trim() !== "" &&
    position !== "half" &&
    (kind === "site" || (site !== "" && population !== null && Number.isInteger(population) && population > 0));

  const reset = () => {
    setKind(null);
    setName("");
    setSite("");
    setPeople("");
    setCode("");
    setLat("");
    setLon("");
    setReason("");
    setStandsIn("");
    setCamp(false);
  };

  const save = async () => {
    if (!ready) return;
    const where = position ?? {};
    const base = { name: name.trim(), health_area_id: area, reason: reason.trim(), ...where };
    const done =
      kind === "site"
        ? await action.run(() => api.addSite(planId, standsIn ? { ...base, located_in_id: standsIn, latitude: null, longitude: null, is_temporary: camp } : { ...base, is_temporary: camp }))
        : await action.run(() =>
            api.addSettlement(planId, { ...base, served_by_id: site, population: population ?? 0, boundary_code: code.trim() || null }),
          );
    if (done) {
      const what = kind === "site" ? `Added the site ${done.name}` : `Added ${done.name} (${population} people)`;
      reset();
      await onChanged(what);
    }
  };

  if (!kind) {
    return (
      <div className="c pad">
        <h3 style={{ margin: 0 }}>Something missing?</h3>
        <p className="muted small" style={{ margin: "4px 0 10px" }}>
          A village the files left out, or a new site closer to some villages. It stays when the plan is built again.
        </p>
        <div className="row">
          <button className="s" onClick={() => setKind("settlement")}>Add a village</button>
          <button className="s" onClick={() => setKind("site")}>Add a site</button>
        </div>
      </div>
    );
  }

  return (
    <div className="c pad rise stack" style={{ gap: 10 }}>
      <h3 style={{ margin: 0 }}>{kind === "site" ? "Add a site" : "Add a village"}</h3>
      <label className="small">
        Name
        <input className="i" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
      </label>
      <label className="small">
        Health area
        <select className="i" value={area} onChange={(e) => { setArea(e.target.value); setSite(""); }}>
          {areas.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
      </label>
      {kind === "settlement" && (
        <>
          <label className="small">
            Served by
            <select className="i" value={site} onChange={(e) => setSite(e.target.value)}>
              <option value="">Choose a site…</option>
              {areaSites.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
          {areaSites.length === 0 && <span className="muted small">This health area has no site yet. Add a site first.</span>}
          <label className="small">
            People
            <input className="i" inputMode="numeric" value={people} onChange={(e) => setPeople(e.target.value)} />
          </label>
          <label className="small">
            HCM boundary code (optional)
            <input className="i" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Leave empty if HCM does not have it" />
          </label>
        </>
      )}
      {kind === "site" && (
        <>
          <label className="small">
            Stands in
            <select className="i" value={standsIn} onChange={(e) => setStandsIn(e.target.value)}>
              <option value="">Not in a village of the plan (give a position below, or none)</option>
              {areaVillages.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          </label>
          <label className="row small" style={{ gap: 8 }}>
            <input type="checkbox" checked={camp} onChange={(e) => setCamp(e.target.checked)} /> A camp for this campaign only (not a health centre)
          </label>
        </>
      )}
      {!(kind === "site" && standsIn) && <Position lat={lat} lon={lon} onLat={setLat} onLon={setLon} />}
      {position === "half" && <span className="down small">Give both latitude and longitude, or neither.</span>}
      <label className="small">
        Why?
        <input className="i" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} placeholder={kind === "site" ? "Some villages are too far from their site" : "Covered last campaign, missing in the file"} />
      </label>
      <ErrorNote error={action.error} />
      <div className="row">
        <button className="b" disabled={!ready || action.busy} onClick={() => void save()}>
          {kind === "site" ? "Add the site" : "Add the village"}
        </button>
        <button className="q" onClick={reset}>Cancel</button>
      </div>
    </div>
  );
}

/** Under a village row: move it to another site of its health area, or remove it if a user added it. */
export function VillageActions({ planId, village, sites, onChanged }: { planId: string; village: Location; sites: Location[]; onChanged: Changed }) {
  const [mode, setMode] = useState<"move" | "remove" | "pin" | null>(null);
  const [site, setSite] = useState("");
  const [lat, setLat] = useState(village.latitude?.toString() ?? "");
  const [lon, setLon] = useState(village.longitude?.toString() ?? "");
  const [reason, setReason] = useState("");
  const action = useAction();
  const others = sites.filter((s) => s.parent_id === village.parent_id && s.id !== village.served_by_id);

  const done = async (what: string) => {
    setMode(null);
    setReason("");
    setSite("");
    await onChanged(what);
  };

  const move = async () => {
    const ok = await action.run(() => api.moveSettlement(planId, village.id, site, reason.trim()));
    if (ok) await done(`Moved ${village.name} to ${others.find((s) => s.id === site)?.name ?? "another site"}`);
  };

  const remove = async () => {
    const ok = await action.run(() => api.removePlace(planId, village.id, reason.trim()));
    if (ok !== undefined) await done(`Removed ${village.name}`);
  };

  const pin = async () => {
    const where = positionOf(lat, lon);
    if (!where || where === "half") return;
    const ok = await action.run(() => api.setPosition(planId, village.id, { ...where, reason: reason.trim() }));
    if (ok) await done(`Put ${village.name} on the map`);
  };
  const pinReady = (() => { const w = positionOf(lat, lon); return w !== null && w !== "half"; })();

  if (!mode) {
    return (
      <span className="row" style={{ gap: 4, justifyContent: "flex-end" }}>
        <button className="q small" onClick={() => setMode("pin")}>{village.latitude === null ? "Place" : "Re-place"}</button>
        {others.length > 0 && <button className="q small" onClick={() => setMode("move")}>Move</button>}
        {village.added_by && <button className="q small" onClick={() => setMode("remove")}>Remove</button>}
      </span>
    );
  }
  return (
    <div className="stack rise" style={{ gap: 6, minWidth: 220 }}>
      {mode === "move" && (
        <select className="i" value={site} onChange={(e) => setSite(e.target.value)}>
          <option value="">Move to…</option>
          {others.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
      )}
      {mode === "pin" && <Position lat={lat} lon={lon} onLat={setLat} onLon={setLon} />}
      <input className="i" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why?" maxLength={1000} />
      <ErrorNote error={action.error} />
      <div className="row" style={{ gap: 6 }}>
        <button
          className="b"
          disabled={action.busy || !reason.trim() || (mode === "move" && !site) || (mode === "pin" && !pinReady)}
          onClick={() => void (mode === "move" ? move() : mode === "pin" ? pin() : remove())}
        >
          {mode === "move" ? "Move" : mode === "pin" ? "Save the place" : "Remove"}
        </button>
        <button className="q" onClick={() => setMode(null)}>Cancel</button>
      </div>
    </div>
  );
}

/** A site a user added that serves nobody can go again. */
export function RemoveSite({ planId, site, onChanged }: { planId: string; site: Location; onChanged: Changed }) {
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);
  const action = useAction();
  if (!open) return <button className="q small" onClick={() => setOpen(true)}>Remove this site</button>;
  return (
    <div className="row rise" style={{ gap: 6 }}>
      <input className="i" style={{ width: 220 }} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why?" />
      <button
        className="b"
        disabled={action.busy || !reason.trim()}
        onClick={async () => {
          const ok = await action.run(() => api.removePlace(planId, site.id, reason.trim()));
          if (ok !== undefined) await onChanged(`Removed the site ${site.name}`);
        }}
      >
        Remove
      </button>
      <button className="q" onClick={() => setOpen(false)}>Cancel</button>
      <ErrorNote error={action.error} />
    </div>
  );
}

/** Where a site is: the village it stands in, or a pin; and whether it is a camp. */
export function SitePlace({ planId, site, villages, onChanged }: { planId: string; site: Location; villages: Location[]; onChanged: Changed }) {
  const [open, setOpen] = useState(false);
  const [standsIn, setStandsIn] = useState(site.located_in_id ?? "");
  const [lat, setLat] = useState(site.located_in_id ? "" : (site.latitude?.toString() ?? ""));
  const [lon, setLon] = useState(site.located_in_id ? "" : (site.longitude?.toString() ?? ""));
  const [camp, setCamp] = useState(site.is_temporary);
  const [reason, setReason] = useState("");
  const action = useAction();
  const areaVillages = villages.filter((v) => v.parent_id === site.parent_id);
  const where = positionOf(lat, lon);
  const ready = reason.trim() !== "" && (standsIn !== "" || (where !== null && where !== "half"));
  const standsInName = villages.find((v) => v.id === site.located_in_id)?.name;

  const save = async () => {
    const body = standsIn
      ? { located_in_id: standsIn, is_temporary: camp, reason: reason.trim() }
      : { ...(where && where !== "half" ? where : {}), is_temporary: camp, reason: reason.trim() };
    const ok = await action.run(() => api.setPosition(planId, site.id, body));
    if (ok) {
      setOpen(false);
      setReason("");
      await onChanged(`Said where ${site.name} is`);
    }
  };

  if (!open) {
    return (
      <span className="small">
        {standsInName ? <>Stands in {standsInName}</> : site.latitude !== null ? <>On the map</> : <span className="muted">Place not known</span>}{" "}
        <button className="q small" onClick={() => setOpen(true)}>Where is it?</button>
      </span>
    );
  }
  return (
    <div className="stack rise" style={{ gap: 8, maxWidth: 520 }}>
      <label className="small">
        Stands in
        <select className="i" value={standsIn} onChange={(e) => setStandsIn(e.target.value)}>
          <option value="">Not in a village of the plan: give its position</option>
          {areaVillages.map((v) => (
            <option key={v.id} value={v.id}>{v.name}</option>
          ))}
        </select>
      </label>
      {!standsIn && <Position lat={lat} lon={lon} onLat={setLat} onLon={setLon} />}
      <label className="row small" style={{ gap: 8 }}>
        <input type="checkbox" checked={camp} onChange={(e) => setCamp(e.target.checked)} /> A camp for this campaign only
      </label>
      <input className="i" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why? e.g. the health centre stands in Kalgoa 1" maxLength={1000} />
      <ErrorNote error={action.error} />
      <div className="row">
        <button className="b" disabled={!ready || action.busy} onClick={() => void save()}>Save</button>
        <button className="q" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  );
}
