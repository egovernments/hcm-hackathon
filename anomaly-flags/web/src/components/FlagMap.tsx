// A map with Leaflet: assigned areas, flags (coloured by severity), and for one flag the route, households and the points of
// evidence. Map tiles are a background only: if they cannot load (blocked, offline) the markers stay correct on a plain
// background and a note says so. Tile requests carry the site origin as referrer, which public tile servers ask for.
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import type { FlagRow, GeoPoint, Worker } from "../api/types";
import { config } from "../config";
import { SEVERITY } from "../labels";

export interface MapPoint extends GeoPoint {
  label?: string;
}
export interface FlagMapProps {
  workers?: Pick<Worker, "id" | "lat" | "lon" | "radius_m" | "area">[];
  flags?: FlagRow[];
  selectedId?: number | null;
  onSelect?: (id: number) => void;
  route?: GeoPoint[];
  households?: (GeoPoint & { visited?: boolean })[];
  points?: MapPoint[];
  area?: { lat: number; lon: number; radius_m: number } | null;
  height?: number;
  /** Mark the assigned households that have no delivery yet. */
  showUnvisited?: boolean;
  label: string;
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 180;

export function FlagMap({
  workers = [],
  flags = [],
  selectedId = null,
  onSelect,
  route = [],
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
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      layer.current = null;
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
    const line = route.filter((p) => finite(p.lat) && finite(p.lon)).map((p) => [p.lat, p.lon] as L.LatLngTuple);
    if (line.length > 1) L.polyline(line, { color: "#1f4fbf", weight: 3, opacity: 0.8 }).addTo(g);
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
