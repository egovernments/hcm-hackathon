// The plan on a map (L7), with Leaflet: outlines, buildings coloured by what they mean for the plan, villages,
// sites and camps, over OpenStreetMap or satellite tiles. Everything on top of the tiles comes from the API.
// The tile servers only see which squares of the map are shown, never plan data.

import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useMemo, useRef } from "react";
import type { Location, MapPoints, Outline } from "../../api/types";
import type { Spot } from "../../lib/questions";
import type { Position } from "../../lib/parse";
import { baseLayers } from "../../lib/tiles";
import { plural } from "../../labels";

export const STATUS_COLOUR: Record<string, string> = {
  covered: "#1C7A4D",
  too_far: "#D98E04",
  site_unknown: "#8A97A8",
  not_in_plan: "#7B4FC9",
  outside_plan: "#C5CCD6",
  gap: "#C0392B",
  owner_unknown: "#A8B0BC",
};

export const STATUS_WORDS: Record<string, string> = {
  covered: "Covered: its site is in reach",
  too_far: "Too far from its site",
  site_unknown: "Its site's place is not known",
  not_in_plan: "In an HCM village the plan does not have",
  outside_plan: "Outside this plan",
  gap: "Outside every village: possibly a missed settlement",
  owner_unknown: "Outside every village; too few villages are mapped to call it a gap",
};

const HEIGHT = 520;
const NO_NOTES: ReadonlyMap<string, string[]> = new Map();

// Leaflet 1.9: a canvas repaint queued just before the map is removed can still run once its canvas is gone, and
// throws "reading 'clearRect'". Skip that repaint; nothing is left to paint.
type CanvasInternals = { _ctx?: CanvasRenderingContext2D; _redrawRequest: number | null; _redraw: () => void };
const canvasProto = L.Canvas.prototype as unknown as CanvasInternals;
const leafletRedraw = canvasProto._redraw;
canvasProto._redraw = function (this: CanvasInternals) {
  if (this._ctx) leafletRedraw.call(this);
  else this._redrawRequest = null;
};

/**
 * Where to draw each place: its own position; else a village at the middle of its outline, and a site beside
 * the village it stands in. Only for drawing; nothing is sent back.
 */
function drawnPlaces(places: Location[], outlines: Outline[]): (Location & { latitude: number; longitude: number })[] {
  const middle = new Map<string, [number, number]>();
  for (const o of outlines) {
    let la = 0,
      lo = 0,
      n = 0;
    for (const poly of o.shape.coordinates)
      for (const ring of poly)
        for (const [lon, lat] of ring) {
          la += lat as number;
          lo += lon as number;
          n++;
        }
    if (n) middle.set(o.boundary_code, [la / n, lo / n]);
  }
  const at = new Map<string, [number, number]>();
  for (const p of places) {
    if (p.latitude !== null && p.longitude !== null) at.set(p.id, [p.latitude, p.longitude]);
    else if (p.level === "settlement" && p.boundary_code && middle.has(p.boundary_code))
      at.set(p.id, middle.get(p.boundary_code) as [number, number]);
  }
  for (const p of places) {
    if (p.level === "site" && !at.has(p.id) && p.located_in_id && at.has(p.located_in_id)) {
      const [la, lo] = at.get(p.located_in_id) as [number, number];
      at.set(p.id, [la - 0.0015, lo + 0.0015]);
    }
  }
  return places
    .filter((p) => (p.level === "site" || p.level === "settlement") && at.has(p.id))
    .map((p) => {
      const [la, lo] = at.get(p.id) as [number, number];
      return { ...p, latitude: la, longitude: lo };
    });
}

function esc(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );
}

function siteIcon(camp: boolean): L.DivIcon {
  const colour = camp ? "#D98E04" : "#0B0C0C";
  return L.divIcon({
    className: "",
    html: `<span style="display:block;width:14px;height:14px;background:${colour};border:2px solid #fff;border-radius:3px;box-shadow:0 1px 3px rgba(0,0,0,.4)"></span>`,
    iconSize: [14, 14],
    iconAnchor: [7, 7],
  });
}

const PIN = L.divIcon({
  className: "",
  html: `<svg width="30" height="40" viewBox="0 0 30 40"><path d="M15 39C6 27 2 21 2 14a13 13 0 0 1 26 0c0 7-4 13-13 25z" fill="#C0392B" stroke="#fff" stroke-width="2"/><circle cx="15" cy="14" r="5" fill="#fff"/></svg>`,
  iconSize: [30, 40],
  iconAnchor: [15, 39],
});

/** About 10 cm: more digits than that say nothing. */
const rounded = (at: L.LatLng): Position => {
  const { lat, lng } = at.wrap();
  return { latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)) };
};

export interface PlanMapProps {
  places: Location[];
  outlines: Outline[];
  points: MapPoints | null;
  /** Credit for the buildings, shown on the map while they are ("Google Open Buildings, CC BY 4.0"). */
  buildingsCredit?: string | null;
  /** The buildings are of one place: zoom to them whenever this key changes. Null: fit the whole plan once. */
  focus?: string | null;
  /** Clicking a village chooses it. */
  onPickVillage?: (locationId: string) => void;
  height?: number;
  /** A question about one spot: mark it, and zoom to it and these places instead of the whole plan. */
  spot?: Spot | null;
  /** What the ring around the spot marks. */
  spotLabel?: string;
  /** Choosing a place: where the pin is now, and what to do when the user clicks the map or pulls the pin. */
  pin?: Position | null;
  onPin?: (at: Position) => void;
  /** What was changed at a place, and why: in its popup, with a ring around the place. */
  notes?: ReadonlyMap<string, string[]>;
}

export function PlanMap({
  places,
  outlines,
  points,
  buildingsCredit = null,
  focus = null,
  onPickVillage,
  height = HEIGHT,
  spot = null,
  spotLabel = "The place of this question",
  pin = null,
  onPin,
  notes = NO_NOTES,
}: PlanMapProps) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const dots = useRef<L.Canvas | null>(null); // one canvas for all buildings, made with the map
  const fitted = useRef<string | null>(null); // what the view was last fitted to
  const pick = useRef(onPickVillage);
  useEffect(() => {
    pick.current = onPickVillage;
  }, [onPickVillage]);
  const picking = onPin !== undefined;
  const onPinNow = useRef(onPin);
  useEffect(() => {
    onPinNow.current = onPin;
  }, [onPin]);
  const drawn = useMemo(() => drawnPlaces(places, outlines), [places, outlines]);

  // The map itself: once.
  useEffect(() => {
    if (!box.current || map.current) return;
    const m = L.map(box.current, { preferCanvas: true, zoomControl: true, scrollWheelZoom: false });
    const { streets, satellite } = baseLayers();
    streets.addTo(m);
    L.control.layers({ Map: streets, Satellite: satellite }, undefined, { position: "topright" }).addTo(m);
    L.control.scale({ imperial: false }).addTo(m);
    m.on("click", (e) => onPinNow.current?.(rounded(e.latlng)));
    m.on("focus", () => m.scrollWheelZoom.enable());
    m.on("blur", () => m.scrollWheelZoom.disable());
    m.setView([0, 0], 2);
    layer.current = L.layerGroup().addTo(m);
    // Buildings get their own pane under the places (overlayPane is 400) that lets clicks through: otherwise their
    // canvas lies on top of the villages' canvas and swallows every click on a village.
    const buildingsPane = m.createPane("buildings");
    buildingsPane.style.zIndex = "350";
    buildingsPane.style.pointerEvents = "none";
    dots.current = L.canvas({ padding: 0.3, pane: "buildings" });
    map.current = m;
    return () => {
      m.stop();
      m.remove();
      map.current = null;
      layer.current = null;
      dots.current = null;
      fitted.current = null;
    };
  }, []);

  // What is on it: again on every change of the plan.
  useEffect(() => {
    const m = map.current;
    const g = layer.current;
    const renderer = dots.current;
    if (!m || !g || !renderer) return;
    g.clearLayers();
    const bounds = L.latLngBounds([]);

    // While the user chooses a place, a click on a village is a click on the map.
    const interactive = !picking;
    for (const o of outlines) {
      const shape = L.geoJSON(o.shape as GeoJSON.MultiPolygon, {
        interactive,
        style: {
          color: o.in_plan ? (o.is_village ? "#5C8CA3" : "#0B4B66") : "#9AA3AF",
          weight: o.is_village ? 1.5 : 2.5,
          dashArray: o.in_plan ? undefined : "5 5",
          fillColor: o.in_plan ? "#0B4B66" : "#9AA3AF",
          fillOpacity: o.in_plan && o.is_village ? 0.06 : 0.02,
        },
      }).bindTooltip(`${esc(o.name)}${o.in_plan ? "" : " (not in this plan)"}`, { sticky: true });
      shape.addTo(g);
      if (o.in_plan) bounds.extend(shape.getBounds());
    }

    if (points) {
      for (const [lat, lon, s] of points.points) {
        const status = points.statuses[s] ?? "";
        L.circleMarker([lat, lon], {
          renderer,
          radius: 2.5,
          stroke: false,
          fillColor: STATUS_COLOUR[status] ?? "#999",
          fillOpacity: 0.9,
          interactive: false,
        }).addTo(g);
      }
    }

    const byId = new Map(drawn.map((p) => [p.id, p]));
    for (const v of drawn.filter((p) => p.level === "settlement")) {
      const site = v.served_by_id ? byId.get(v.served_by_id) : undefined;
      if (site)
        L.polyline(
          [
            [v.latitude, v.longitude],
            [site.latitude, site.longitude],
          ],
          { color: "#0B0C0C", weight: 1.5, opacity: 0.45, dashArray: "4 4", interactive: false },
        ).addTo(g);
    }
    if (spot?.at)
      L.circleMarker([spot.at.latitude, spot.at.longitude], {
        radius: 13,
        color: "#C0392B",
        weight: 4,
        fillOpacity: 0,
        interactive: false,
      }).addTo(g);
    for (const p of drawn) {
      const why = (notes.get(p.id) ?? []).map((note) => `<br>✎ ${esc(note)}`).join("");
      if (why)
        L.circleMarker([p.latitude, p.longitude], {
          radius: 13,
          color: "#1C7A4D",
          weight: 3,
          fillOpacity: 0,
          interactive: false,
        }).addTo(g);
      const people = p.numbers.population?.final_value;
      const peopleText = typeof people === "number" ? `<br>${people.toLocaleString("en-US")} people` : "";
      if (p.level === "site") {
        L.marker([p.latitude, p.longitude], {
          icon: siteIcon(p.is_temporary),
          zIndexOffset: 1000,
          interactive,
        })
          .bindTooltip(`<strong>${esc(p.name)}</strong>`, {
            permanent: true,
            direction: "bottom",
            offset: [0, 8],
            className: "map-label",
          })
          .bindPopup(`<strong>${p.is_temporary ? "Camp" : "Site"}: ${esc(p.name)}</strong>${peopleText}${why}`)
          .addTo(g);
      } else {
        L.circleMarker([p.latitude, p.longitude], {
          interactive,
          radius: 6,
          color: "#fff",
          weight: 2,
          fillColor: "#0B4B66",
          fillOpacity: 1,
        })
          .on("click", () => pick.current?.(p.id))
          .bindTooltip(esc(p.name), { permanent: true, direction: "right", offset: [8, 0], className: "map-label" })
          .bindPopup(
            `<strong>Village: ${esc(p.name)}</strong>${peopleText}${p.site_name ? `<br>Served by ${esc(p.site_name)}` : ""}${why}`,
          )
          .addTo(g);
      }
      bounds.extend([p.latitude, p.longitude]);
    }
    const pointBounds = L.latLngBounds((points?.points ?? []).map(([lat, lon]) => [lat, lon] as [number, number]));
    if (!bounds.isValid() && pointBounds.isValid()) bounds.extend(pointBounds);

    // Fit once for the whole plan; again each time the buildings are of another place.
    const spotBounds = L.latLngBounds(
      drawn.filter((p) => spot?.ids.includes(p.id)).map((p) => [p.latitude, p.longitude] as [number, number]),
    );
    if (spot?.at) spotBounds.extend([spot.at.latitude, spot.at.longitude]);
    const target = spotBounds.isValid() ? spotBounds : focus && pointBounds.isValid() ? pointBounds : bounds;
    const key = spot ? JSON.stringify(spot) : (focus ?? "plan");
    if (target.isValid() && fitted.current !== key) {
      m.fitBounds(target, { padding: spot ? [70, 70] : [30, 30], animate: false, maxZoom: 15 });
      fitted.current = key;
    }
  }, [outlines, points, drawn, focus, spot, notes, picking]);

  // The pin, on its own: moving it must not draw everything again.
  const [latitude, longitude] = [pin?.latitude, pin?.longitude];
  useEffect(() => {
    const m = map.current;
    if (!m || !picking) return;
    m.getContainer().style.cursor = "crosshair";
    if (latitude === undefined || longitude === undefined) return;
    const marker = L.marker([latitude, longitude], { icon: PIN, draggable: true, zIndexOffset: 2000 });
    marker.on("dragend", () => onPinNow.current?.(rounded(marker.getLatLng())));
    marker.addTo(m);
    if (!m.getBounds().contains([latitude, longitude])) m.setView([latitude, longitude], 13, { animate: false });
    return () => {
      marker.remove();
    };
  }, [picking, latitude, longitude]);

  // The licence of the buildings asks for credit wherever they are shown.
  useEffect(() => {
    const m = map.current;
    if (!m || !buildingsCredit || !points) return;
    const credit = `Buildings: ${esc(buildingsCredit)}`;
    m.attributionControl.addAttribution(credit);
    return () => {
      m.attributionControl.removeAttribution(credit);
    };
  }, [buildingsCredit, points]);

  const empty = !outlines.length && !drawn.length && !points?.points.length;
  const shown = points ? points.statuses.filter((_, i) => points.points.some((x) => x[2] === i)) : [];

  return (
    <div>
      {empty && (
        <p className="muted small" style={{ margin: "0 0 8px" }}>
          {picking
            ? "No village or site of this plan is on the map yet. Zoom in to find the place."
            : "Nothing to draw yet. Load outlines, switch on buildings, or say where sites and villages are."}
        </p>
      )}
      {/* isolate: Leaflet's own layers (z-index 400–1000) stay under the sticky header and the drawer */}
      <div
        ref={box}
        style={{ height, borderRadius: 10, border: "1px solid var(--line)", isolation: "isolate", zIndex: 0 }}
        aria-label="Map of the plan"
      />
      <div className="row small" style={{ gap: "4px 16px", marginTop: 8 }}>
        {drawn.some((p) => p.level === "site" && !p.is_temporary) && (
          <span>
            <Swatch colour="#0B0C0C" square /> Site
          </span>
        )}
        {drawn.some((p) => p.level === "site" && p.is_temporary) && (
          <span>
            <Swatch colour="#D98E04" square /> Camp
          </span>
        )}
        {drawn.some((p) => p.level === "settlement") && (
          <span>
            <Swatch colour="#0B4B66" /> Village
          </span>
        )}
        {spot?.at && (
          <span>
            <Swatch colour="#C0392B" ring /> {spotLabel}
          </span>
        )}
        {notes.size > 0 && (
          <span>
            <Swatch colour="#1C7A4D" ring /> Changed by you: click it to see why
          </span>
        )}
        {shown.map((s) => (
          <span key={s}>
            <Swatch colour={STATUS_COLOUR[s] ?? "#999"} /> {STATUS_WORDS[s] ?? s}
          </span>
        ))}
        {points && points.points.length < points.total && (
          <span className="muted">
            Showing {plural(points.points.length, "building")} of {points.total.toLocaleString("en-US")}
          </span>
        )}
      </div>
      <p className="muted small" style={{ margin: "4px 0 0" }}>
        <span className="with-a-mouse">Click the map to zoom with the mouse wheel.</span>
        {picking ? "" : " Click a place for its numbers."}
      </p>
    </div>
  );
}

export function Swatch({ colour, square = false, ring = false }: { colour: string; square?: boolean; ring?: boolean }) {
  return (
    <span
      style={{
        display: "inline-block",
        width: 10,
        height: 10,
        borderRadius: square ? 2 : 7,
        background: ring ? undefined : colour,
        border: ring ? `3px solid ${colour}` : undefined,
        boxSizing: "border-box",
        marginRight: 4,
        verticalAlign: "middle",
      }}
    />
  );
}
