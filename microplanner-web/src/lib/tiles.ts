import L from "leaflet";
import { config } from "../config";

/** The backgrounds a map can have. */
export function baseLayers() {
  const layer = ({ url, attribution }: { url: string; attribution: string }) =>
    L.tileLayer(url, { maxZoom: 19, attribution });
  return { streets: layer(config.map.streets), satellite: layer(config.map.satellite) };
}
