// The health areas on a map, in the colour of how far they are, with their names and a card under the mouse.
// Plain at first, so that the colours are easy to see; streets and satellite are a click away.

import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import type { AreaFacts, CollectArea, Collection } from "../../api/collectTypes";
import { GROUPS, groupOf } from "../../lib/collect";
import { labelsThatFit } from "../../lib/mapLabels";
import { baseLayers } from "../../lib/tiles";
import { AreaCard } from "./AreaCard";

export type Outlines = GeoJSON.FeatureCollection<GeoJSON.Geometry, { code: string }>;

const LABEL = { letter: 7.2, height: 18 }; // pixels, of the 12 px font of .area-label
const CARD = { width: 264, height: 210 };

interface Shape {
  layer: L.GeoJSON;
  label: L.Marker;
  words: HTMLElement;
}
/** The card of a health area, beside its middle and always inside the map. */
interface Spot {
  left: number;
  top?: number;
  bottom?: number;
}

/** The middle of its largest part, for the name. Needs the map it is on. */
function middleOf(shape: L.GeoJSON): L.LatLng {
  const size = (l: L.Polygon) => l.getBounds().getNorthEast().distanceTo(l.getBounds().getSouthWest());
  const parts = shape.getLayers().filter((l): l is L.Polygon => l instanceof L.Polygon);
  const [largest] = parts.sort((a, b) => size(b) - size(a));
  return largest ? largest.getCenter() : shape.getBounds().getCenter();
}

export function AreasMap({
  outlines,
  areas,
  collection,
  facts,
  shown,
  lit,
  onLit,
  onPick,
}: {
  outlines: Outlines;
  areas: CollectArea[];
  collection: Collection;
  facts: ReadonlyMap<string, AreaFacts>;
  /** The ids that are not filtered away; the others turn pale. */
  shown: ReadonlySet<string>;
  /** The health area under the mouse, here or in the list. */
  lit: string | null;
  onLit: (id: string | null) => void;
  onPick: (area: CollectArea) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const shapes = useRef(new Map<string, Shape>()); // by the code of the health area
  const [onStreets, setOnStreets] = useState(false);
  const [spot, setSpot] = useState<Spot | null>(null);
  const now = useRef({ areas, onLit, onPick });
  useEffect(() => {
    now.current = { areas, onLit, onPick };
  }, [areas, onLit, onPick]);

  // The map itself: once.
  useEffect(() => {
    if (!box.current) return;
    const m = L.map(box.current, { scrollWheelZoom: false, zoomSnap: 0.25 });
    m.attributionControl.setPrefix(false);
    const plain = L.layerGroup().addTo(m);
    const { streets, satellite } = baseLayers();
    L.control
      .layers({ Plain: plain, Map: streets, Satellite: satellite }, undefined, { position: "topright" })
      .addTo(m);
    m.on("baselayerchange", (e) => setOnStreets(e.layer !== plain));
    m.setView([0, 0], 2);
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);

  // The outlines: they do not change while the answers come in.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const drawn = shapes.current;
    const areaOf = (code: string) => now.current.areas.find((a) => a.boundary_code === code);
    const all = L.featureGroup();
    for (const feature of outlines.features) {
      const { code } = feature.properties;
      const layer = L.geoJSON(feature);
      const words = document.createElement("span"); // text, never HTML: names come from outside
      words.textContent = areaOf(code)?.boundary_name ?? "";
      const label = L.marker(layer.getBounds().getCenter(), {
        icon: L.divIcon({ className: "area-label", html: words, iconSize: [0, 0] }),
        interactive: false,
        keyboard: false,
      });
      layer.on("mouseover", () => now.current.onLit(areaOf(code)?.id ?? null));
      layer.on("mouseout", () => now.current.onLit(null));
      layer.on("click", () => {
        const area = areaOf(code);
        if (area) now.current.onPick(area);
      });
      layer.addTo(all);
      drawn.set(code, { layer, label, words });
    }
    all.addTo(m);
    const placeLabels = () => {
      const boxes = [...drawn].map(([id, { layer, label }]) => {
        const at = m.latLngToContainerPoint(label.getLatLng());
        const [west, east] = [layer.getBounds().getSouthWest(), layer.getBounds().getNorthEast()];
        const letters = areaOf(id)?.boundary_name.length ?? 0;
        return {
          id,
          x: at.x,
          y: at.y,
          width: letters * LABEL.letter,
          height: LABEL.height,
          room: m.latLngToContainerPoint(east).x - m.latLngToContainerPoint(west).x,
        };
      });
      const fit = labelsThatFit(boxes);
      for (const [id, { label }] of drawn) {
        if (fit.has(id)) label.addTo(m);
        else label.remove();
      }
    };
    m.on("zoomend resize", placeLabels);
    if (all.getBounds().isValid()) m.fitBounds(all.getBounds(), { padding: [16, 16], animate: false });
    for (const { layer, label } of drawn.values()) label.setLatLng(middleOf(layer));
    placeLabels();
    return () => {
      m.off("zoomend resize", placeLabels);
      all.remove();
      for (const { label } of drawn.values()) label.remove();
      drawn.clear();
    };
  }, [outlines]);

  // Their colours: again with every answer, filter and move of the mouse.
  useEffect(() => {
    for (const area of areas) {
      const shape = shapes.current.get(area.boundary_code);
      if (!shape) continue;
      const isLit = area.id === lit;
      const visible = shown.has(area.id);
      const group = GROUPS[groupOf(area)];
      shape.words.classList.toggle("on-dark", visible && !onStreets && group.isDark === true);
      shape.layer.setStyle({
        color: isLit ? "#0B0C0C" : area.is_late ? "#B91900" : "#fff",
        weight: isLit ? 3 : area.is_late ? 2.5 : 1.5,
        fillColor: group.colour,
        fillOpacity: (visible ? 0.92 : 0.18) * (onStreets ? 0.65 : 1),
      });
      if (isLit || area.is_late) shape.layer.bringToFront();
    }
  }, [areas, outlines, lit, shown, onStreets]);

  const area = areas.find((a) => a.id === lit);
  const code = area?.boundary_code;
  useEffect(() => {
    const m = map.current;
    const shape = code === undefined ? undefined : shapes.current.get(code);
    if (!m || !shape) return setSpot(null);
    const size = m.getSize();
    const bounds = shape.layer.getBounds();
    const above = m.latLngToContainerPoint(bounds.getNorthEast());
    const below = m.latLngToContainerPoint(bounds.getSouthWest());
    const left = Math.max(8, Math.min(size.x - CARD.width - 8, (above.x + below.x) / 2 - CARD.width / 2));
    // Where there is more room: over the place or under it, never on it.
    setSpot(
      above.y > size.y - below.y
        ? { left, bottom: Math.min(size.y - above.y + 8, size.y - CARD.height) }
        : { left, top: Math.min(below.y + 8, size.y - CARD.height) },
    );
  }, [code, outlines]);

  return (
    <div className="areas-map">
      <div ref={box} className="canvas" />
      {area && spot && (
        <div className="area-card" style={{ width: CARD.width, ...spot }}>
          <AreaCard area={area} collection={collection} facts={facts.get(area.boundary_code)} />
        </div>
      )}
    </div>
  );
}
