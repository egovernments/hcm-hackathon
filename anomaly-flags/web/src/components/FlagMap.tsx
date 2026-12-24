// A map with Leaflet: assigned areas, flags (coloured by severity), and for one flag the route, households and the points of
// evidence. Map tiles are a background only: if they cannot load (blocked, offline) the markers stay correct on a plain
// background and a note says so. Tile requests carry the site origin as referrer, which public tile servers ask for.
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import type { FlagRow, GeoPoint, Worker } from "../api/types";
import { config } from "../config";
import { SEVERITY } from "../labels";
import { bearing, metres, tripLabels, tripsOutside } from "../lib/trips";

export interface MapPoint extends GeoPoint {
  label?: string;
}
export interface FlagMapProps {
  workers?: Pick<Worker, "id" | "lat" | "lon" | "radius_m" | "area">[];
  flags?: FlagRow[];
  selectedId?: number | null;
  onSelect?: (id: number) => void;
  route?: GeoPoint[];
  /** Position in `route` to follow, with a short trail behind it. Null or left out: the whole day. */
  at?: number | null;
  households?: (GeoPoint & { visited?: boolean })[];
  points?: MapPoint[];
  area?: { lat: number; lon: number; radius_m: number } | null;
  height?: number;
  /** Mark the assigned households that have no delivery yet. */
  showUnvisited?: boolean;
  label: string;
}

const NO_ROUTE: GeoPoint[] = [];
const ROUTE = "#1f4fbf";
const TRAIL = 8; // positions shown behind the worker while following the day
const ARROW_FROM_M = 400; // shorter steps get no arrow
const ll = (p: GeoPoint): L.LatLngTuple => [p.lat, p.lon];

function arrow(a: GeoPoint, b: GeoPoint) {
  const turn = Math.round(bearing(a, b));
  const html = `<svg viewBox="-9 -9 18 18" width="18" height="18" aria-hidden="true"><path transform="rotate(${turn})" d="M0-7 6 6 0 3-6 6Z" fill="${ROUTE}" stroke="#fff" stroke-width="1.5"/></svg>`;
  return L.marker([(a.lat + b.lat) / 2, (a.lon + b.lon) / 2], {
    icon: L.divIcon({ html, className: "map-arrow", iconSize: [18, 18] }),
    interactive: false,
    keyboard: false,
  });
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 180;

export function FlagMap({
  workers = [],
  flags = [],
  selectedId = null,
  onSelect,
  route = NO_ROUTE,
  at = null,
  households = [],
  points = [],
  area = null,
  height = 420,
  showUnvisited = false,
  label,
}: FlagMapProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const trail = useRef<L.LayerGroup | null>(null);
  const fitted = useRef(false);
  const [tilesFailed, setTilesFailed] = useState(false);

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: true, attributionControl: true }).setView([12.97, 77.6], 11);
    if (config.map.tiles) {
      let errors = 0;
      const tiles = L.tileLayer(config.map.tilesUrl, {
        maxZoom: 18,
        attribution: config.map.attribution,
        referrerPolicy: "strict-origin-when-cross-origin",
      });
      tiles.on("tileerror", () => {
        errors += 1;
        if (errors >= 4) setTilesFailed(true);
      });
      tiles.on("tileload", () => {
        errors = 0;
        setTilesFailed(false);
      });
      tiles.addTo(m);
    } else {
      setTilesFailed(true);
    }
    layer.current = L.layerGroup().addTo(m);
    trail.current = L.layerGroup().addTo(m);
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      layer.current = null;
      trail.current = null;
      fitted.current = false;
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    const g = layer.current;
    if (!m || !g) return;
    g.clearLayers();
    const bounds: L.LatLngTuple[] = [];
    const add = (lat: unknown, lon: unknown) => {
      if (finite(lat) && finite(lon)) bounds.push([lat, lon]);
    };

    for (const w of workers) {
      if (!finite(w.lat) || !finite(w.lon)) continue;
      L.circle([w.lat, w.lon], { radius: w.radius_m, color: "#0b5f58", weight: 1, opacity: 0.5, fillOpacity: 0.05 })
        .bindTooltip(`${w.id} · ${w.area}`, { className: "map-label", sticky: true })
        .addTo(g);
      add(w.lat, w.lon);
    }
    if (area && finite(area.lat) && finite(area.lon)) {
      L.circle([area.lat, area.lon], {
        radius: area.radius_m,
        color: "#0b5f58",
        weight: 2,
        dashArray: "6 6",
        fillOpacity: 0.04,
      })
        .bindTooltip("Assigned area", { className: "map-label", permanent: false })
        .addTo(g);
      add(area.lat, area.lon);
    }
    for (const h of households) {
      if (!finite(h.lat) || !finite(h.lon)) continue;
      const missed = showUnvisited && h.visited === false;
      L.circleMarker([h.lat, h.lon], {
        radius: missed ? 6 : 3,
        color: missed ? "#fff" : "#0b5f58",
        weight: 1,
        fillColor: missed ? "#912018" : "#0b5f58",
        fillOpacity: missed ? 1 : 0.5,
      }).addTo(g);
      if (showUnvisited) add(h.lat, h.lon);
    }
    for (const p of route) {
      if (!finite(p.lat) || !finite(p.lon)) continue;
      L.circleMarker(ll(p), { radius: 2.5, stroke: false, fillColor: ROUTE, fillOpacity: 0.45 }).addTo(g);
    }
    for (const p of points) {
      if (!finite(p.lat) || !finite(p.lon)) continue;
      L.circleMarker([p.lat, p.lon], { radius: 7, color: "#fff", weight: 2, fillColor: "#912018", fillOpacity: 1 })
        .bindTooltip(p.label ?? "Evidence", { className: "map-label" })
        .addTo(g);
      add(p.lat, p.lon);
    }
    for (const f of flags) {
      if (!finite(f.lat) || !finite(f.lon)) continue;
      const sev = SEVERITY[f.severity];
      const chosen = f.id === selectedId;
      const marker = L.circleMarker([f.lat, f.lon], {
        radius: chosen ? 11 : 8,
        color: chosen ? "#17212f" : "#fff",
        weight: chosen ? 3 : 2,
        fillColor: sev.colour,
        fillOpacity: 1,
      }).bindTooltip(`#${f.id} ${f.title}`, { className: "map-label" });
      if (onSelect) marker.on("click", () => onSelect(f.id));
      marker.addTo(g);
      add(f.lat, f.lon);
    }
    if (bounds.length && !fitted.current) {
      m.fitBounds(L.latLngBounds(bounds).pad(0.2), { maxZoom: 15 });
      fitted.current = true;
    }
  }, [workers, flags, selectedId, onSelect, route, households, points, area, showUnvisited]);

  // The day as a story: the trips outside the area or, while following the day, the worker with a short trail that fades.
  useEffect(() => {
    const g = trail.current;
    if (!g) return;
    g.clearLayers();
    const day = route.filter((p) => finite(p.lat) && finite(p.lon));
    if (at === null) {
      if (!area || !finite(area.lat) || !finite(area.lon)) return;
      const trips = tripsOutside(day, area);
      for (const t of trips) {
        L.polyline(t.path.map(ll), { color: "#fff", weight: 7, opacity: 0.9 }).addTo(g);
        L.polyline(t.path.map(ll), { color: ROUTE, weight: 3.5 }).addTo(g);
        t.path.slice(1).forEach((p, i) => {
          if (metres(t.path[i]!, p) >= ARROW_FROM_M) arrow(t.path[i]!, p).addTo(g);
        });
      }
      for (const label of tripLabels(trips)) {
        L.tooltip({ permanent: true, direction: "right", offset: [12, 0], className: "map-label" })
          .setLatLng(ll(label.at))
          .setContent(label.text)
          .addTo(g);
      }
      return;
    }
    const seen = day.slice(Math.max(0, at - TRAIL), at + 1);
    seen.slice(1).forEach((p, i) => {
      const opacity = (i + 2) / seen.length;
      L.polyline([ll(seen[i]!), ll(p)], { color: ROUTE, weight: 4, opacity }).addTo(g);
    });
    const here = seen[seen.length - 1];
    if (here)
      L.circleMarker(ll(here), { radius: 9, color: "#fff", weight: 3, fillColor: ROUTE, fillOpacity: 1 }).addTo(g);
  }, [route, area, at]);

  return (
    <div className="mapwrap" style={{ height }}>
      <div ref={el} className="map" role="region" aria-label={label} />
      {tilesFailed && (
        <p className="mapnote small" role="status">
          {config.map.tiles
            ? "The map background could not load. The markers are still in the right places."
            : "The map background is switched off. The markers are still in the right places."}
        </p>
      )}
    </div>
  );
}
