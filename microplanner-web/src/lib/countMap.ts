// The map of the plan page: which outlines to draw and how close each one's people are to the last campaign.
// Health areas when the plan has several of them, else the villages of the one it has. No UI here.

import type { Comparison, Dashboard, Location, Outline } from "../api/types";
import { comparisonRows, type Verdict } from "./comparison";

export interface Shape {
  code: string;
  name: string;
  /** For drawing, in the box of `CountMap`. */
  path: string;
  /** Where the name goes: the middle of its largest part. */
  middle: [number, number];
  verdict: Verdict;
  /** What a click chooses: the health area, or the site that serves the village. Empty: only to look at. */
  picks: string | null;
}

export interface CountMap {
  width: number;
  height: number;
  shapes: Shape[];
  /** The border around them, when they are villages. */
  frame: string | null;
}

const WIDTH = 760;
const MAX_HEIGHT = 460;
const MARGIN = 26;

type Ring = number[][];

/** Twice the area of a ring, without its sign. */
function size(ring: Ring): number {
  let sum = 0;
  ring.forEach(([x = 0, y = 0], i) => {
    const [nx = 0, ny = 0] = ring[(i + 1) % ring.length] ?? [];
    sum += x * ny - nx * y;
  });
  return Math.abs(sum);
}

export function countMap(
  outlines: Outline[],
  places: Location[],
  dashboard: Dashboard,
  comparison: Comparison[],
): CountMap | null {
  const several = dashboard.areas.length > 1;
  const byCode = new Map(places.flatMap((p) => (p.boundary_code ? [[p.boundary_code, p] as const] : [])));
  const { villages } = comparisonRows(dashboard, comparison, []);
  const verdicts = new Map(villages.map((r) => [r.key, r.verdict]));
  const areaCodes = new Set(dashboard.areas.map((a) => a.boundary_code));
  for (const a of several ? dashboard.areas : []) {
    const gap = a.registered?.gap_percent ?? null;
    if (a.boundary_code)
      verdicts.set(
        a.boundary_code,
        gap === null ? "no_data" : Math.abs(gap) > dashboard.gap_limit_percent ? "check" : "ok",
      );
  }
  const wanted = outlines.filter((o) => {
    const level = byCode.get(o.boundary_code)?.level;
    return several ? areaCodes.has(o.boundary_code) : level === "settlement";
  });
  if (!wanted.length) return null;
  const around = several ? undefined : outlines.find((o) => areaCodes.has(o.boundary_code));

  // Close to the villages: the border around them may run out of the picture.
  const points = wanted.flatMap((o) => o.shape.coordinates.flat(2));
  const xs = points.map(([x = 0]) => x);
  const ys = points.map(([, y = 0]) => y);
  // Not Math.min(...xs): a district has more points than a call takes arguments.
  const least = (values: number[]) => values.reduce((a, b) => Math.min(a, b), Infinity);
  const most = (values: number[]) => values.reduce((a, b) => Math.max(a, b), -Infinity);
  const [left, right, bottom, top] = [least(xs), most(xs), least(ys), most(ys)];
  const squeeze = Math.cos((((bottom + top) / 2) * Math.PI) / 180);
  const across = Math.max((right - left) * squeeze, 1e-9);
  const up = Math.max(top - bottom, 1e-9);
  const scale = Math.min((WIDTH - 2 * MARGIN) / across, (MAX_HEIGHT - 2 * MARGIN) / up);
  const width = across * scale + 2 * MARGIN;
  const height = up * scale + 2 * MARGIN;
  const at = ([x = 0, y = 0]: number[]): [number, number] => [
    Math.round(((x - left) * squeeze * scale + MARGIN) * 10) / 10,
    Math.round(((top - y) * scale + MARGIN) * 10) / 10,
  ];
  const pathOf = (o: Outline) =>
    o.shape.coordinates
      .flat()
      .map((ring) => `M${ring.map((p) => at(p).join(" ")).join("L")}Z`)
      .join("");

  return {
    width,
    height,
    frame: around ? pathOf(around) : null,
    shapes: wanted.map((o) => {
      const place = byCode.get(o.boundary_code);
      const largest = o.shape.coordinates
        .map((polygon) => polygon[0] ?? [])
        .reduce((a, b) => (size(b) > size(a) ? b : a), []);
      const ring = largest.map(at);
      const box = [0, 1].map((i) => {
        const v = ring.map((p) => p[i] ?? 0);
        return (least(v) + most(v)) / 2;
      });
      return {
        code: o.boundary_code,
        name: place?.name ?? o.name,
        path: pathOf(o),
        middle: [box[0] ?? 0, box[1] ?? 0],
        verdict: verdicts.get(o.boundary_code) ?? "no_data",
        picks: (several ? place?.id : place?.served_by_id) ?? null,
      };
    }),
  };
}
