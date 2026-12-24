// Map of the user's areas, shaded by open flags. Areas only: the dashboard
// never draws single delivery points (hackathon rules and the engine design).
// Street tiles are off by default so the demo works offline and no location
// leaves the machine; the user can switch them on.

import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import { areaShort } from "../utils/format.js";
import "leaflet/dist/leaflet.css";

const TILE_URL = import.meta.env.VITE_MAP_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_KEY = "fw-street-tiles";

// Sequential blue (data-viz reference ramp), light = few open flags.
const RAMP = ["#e8f1fc", "#cce3fd", "#9dc8f7", "#6aabf1", "#257de0"];
const shade = (open) => RAMP[Math.min(open, RAMP.length - 1)];

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function centreOf(feature) {
  const g = feature.geometry;
  if (g.type === "Point") return [g.coordinates[1], g.coordinates[0]];
  const ring = g.coordinates[0].slice(0, -1);
  const lat = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  const lng = ring.reduce((s, p) => s + p[0], 0) / ring.length;
  return [lat, lng];
}

export function AreaMap({ areas, counts = [], selectedArea, highlightArea, onSelectArea, variant = "home", label = "Map of your areas", word = "Open" }) {
  const el = useRef(null);
  const map = useRef(null);
  const layer = useRef(null);
  const tiles = useRef(null);
  const fitted = useRef(false);
  const [street, setStreet] = useState(() => localStorage.getItem(TILE_KEY) === "on");
  const byPath = useMemo(() => Object.fromEntries(counts.map((c) => [c.areaPath, c])), [counts]);

  const lastBounds = useRef(null);
  const lastView = useRef(null);

  useEffect(() => {
    map.current = L.map(el.current, { scrollWheelZoom: false, attributionControl: true, zoomSnap: 0.25 });
    layer.current = L.layerGroup().addTo(map.current);
    // The grid reflows after first paint; keep the areas framed when the box changes size.
    const observer = new ResizeObserver(() => {
      if (!map.current) return;
      map.current.invalidateSize();
      if (lastView.current) map.current.setView(lastView.current[0], lastView.current[1]);
      else if (lastBounds.current) map.current.fitBounds(lastBounds.current, { padding: [16, 16] });
    });
    observer.observe(el.current);
    return () => {
      observer.disconnect();
      map.current.remove();
      map.current = null;
      tiles.current = null; // they belonged to the removed map
      fitted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!map.current) return;
    localStorage.setItem(TILE_KEY, street ? "on" : "off");
    if (street && !tiles.current) {
      tiles.current = L.tileLayer(TILE_URL, { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(map.current);
    } else if (!street && tiles.current) {
      tiles.current.remove();
      tiles.current = null;
    }
  }, [street]);

  useEffect(() => {
    if (!map.current || !areas) return;
    layer.current.clearLayers();
    const features = areas.features;
    const bounds = [];
    for (const f of features) {
      const path = f.properties.areaPath;
      const c = byPath[path] || { open: 0, high: 0 };
      const isSel = selectedArea === path || highlightArea === path;
      const dim = variant === "page" && highlightArea && highlightArea !== path;
      const style = {
        color: isSel ? "#0b0c0c" : "#505a5f",
        weight: isSel ? 3 : 1.5,
        fillColor: variant === "page" ? (isSel ? "#6aabf1" : "#eeeeee") : shade(c.open),
        fillOpacity: dim ? 0.35 : 0.75,
      };
      const shape = f.geometry.type === "Point"
        ? L.circle(centreOf(f), { radius: 500, ...style })
        : L.geoJSON(f, { style: () => style });
      if (onSelectArea) shape.on("click", () => onSelectArea(selectedArea === path ? "" : path));
      shape.addTo(layer.current);
      const latlng = centreOf(f);
      bounds.push(latlng);
      if (f.geometry.type === "Polygon") f.geometry.coordinates[0].forEach((p) => bounds.push([p[1], p[0]]));
      const counted = variant === "page" ? "" : `<br><b>${c.open}</b> ${word.toLowerCase()}${c.high ? ` · <span class="hi">▲${c.high}</span>` : ""}`;
      // No size or anchor: the label centres itself on the point (CSS translate).
      const icon = L.divIcon({ className: "", html: `<div class="fw-area-label">${escapeHtml(f.properties.name)}${counted}</div>`, iconSize: null });
      const marker = L.marker(latlng, { icon, keyboard: false, interactive: !!onSelectArea });
      if (onSelectArea) marker.on("click", () => onSelectArea(selectedArea === path ? "" : path));
      marker.addTo(layer.current);
    }
    if (bounds.length && !fitted.current) {
      lastBounds.current = bounds;
      map.current.fitBounds(bounds, { padding: [16, 16] });
      fitted.current = true;
    }
    if (variant === "page" && highlightArea) {
      // Frame the flag's area with some of its neighbours' edges around it.
      const target = features.find((f) => f.properties.areaPath === highlightArea);
      if (target) {
        const own = target.geometry.type === "Polygon"
          ? target.geometry.coordinates[0].map((p) => [p[1], p[0]])
          : [centreOf(target)];
        const box = L.latLngBounds(own).pad(own.length > 1 ? 0.25 : 0.02);
        lastView.current = null;
        lastBounds.current = box;
        map.current.fitBounds(box, { padding: [12, 12], maxZoom: 15 });
      }
    }
  }, [areas, byPath, selectedArea, highlightArea, onSelectArea, variant, word]);

  return (
    <div className="fw-map-wrap">
      <div ref={el} className={`fw-map ${variant}`} role="img" aria-label={label} />
      <div className="fw-map-legend">
        {variant !== "page" && (
          <>
            <span>{word} flags per area:</span>
            <span className="ramp" aria-hidden="true">
              {RAMP.map((c) => <span key={c} style={{ background: c }} />)}
            </span>
            <span>0 → {RAMP.length - 1}+</span>
            <span><span className="fw-sev high"><i aria-hidden="true">▲</i></span> high, {word.toLowerCase()}</span>
          </>
        )}
        <label className="fw-check">
          <input type="checkbox" checked={street} onChange={(e) => setStreet(e.target.checked)} />
          Street map (online)
        </label>
      </div>
    </div>
  );
}

/** The same counts as the map, as a table that also filters the list. */
export function AreaTable({ counts = [], selectedArea, onSelectArea, word = "Open" }) {
  if (!counts.length) return null;
  // The engine's summary has no escalated count per area yet.
  const withEscalated = counts.some((a) => a.escalated !== undefined);
  return (
    <div className="fw-table-wrap">
      <table className="fw-table">
        <caption className="fw-sr">{word} flags per area</caption>
        <thead>
          <tr>
            <th>Area</th>
            <th className="r">{word}</th>
            <th className="r">High</th>
            {withEscalated && <th className="r">Reported</th>}
          </tr>
        </thead>
        <tbody>
          {counts.map((a) => (
            <tr key={a.areaPath} className={selectedArea === a.areaPath ? "live" : ""}>
              <td>
                <button type="button" className="fw-btn link" title={a.areaPath} aria-pressed={selectedArea === a.areaPath} onClick={() => onSelectArea(selectedArea === a.areaPath ? "" : a.areaPath)}>
                  {a.name || areaShort(a.areaPath)}
                </button>
              </td>
              <td className="r">{a.open}</td>
              <td className="r">{a.high}</td>
              {withEscalated && <td className="r">{a.escalated ?? "–"}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
