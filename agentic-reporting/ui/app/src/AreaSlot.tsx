import { useEffect, useState } from "react";
import { areaFilters, areaOf, cap, useOptions, type Place } from "./lib";
import { Choices, Slot, type Opt } from "./Popover";
import { share, useApp } from "./store";
import type { Filter, Spec } from "./types";

/* Only areas this role can see: the sharing service lists them. */
export function AreaSlot({ spec, onPick }: { spec: Spec; onPick: (f: Filter[]) => void }) {
  const app = useApp(), lgas = useOptions(app.share ? undefined : "lga"), [ps, set] = useState<Place[] | null>(null), [cut, setCut] = useState("");
  useEffect(() => { if (!app.share) return; let on = true; share(app.role, "/options").then((d) => { if (on) { set(d.areas ?? []); setCut(typeof d.areasCut === "string" ? d.areasCut : ""); } }).catch(() => on && set([])); return () => { on = false; }; }, [app.role, app.share]);
  const now = areaOf(spec.filters), own = app.me?.area && app.me.area.code !== "*" ? app.me.area.label : "everywhere";
  const list: Opt[] | null = app.share ? ps && ps.filter((p) => p.code !== "*" && p.code !== app.me?.area?.code).map((p) => ({ key: p.code, label: p.name, plain: p.label === p.name ? undefined : p.label, group: p.level })) : lgas && lgas.filter((x) => x.value !== "(none)").map((x) => ({ key: "lga:" + x.value, label: String(x.value), group: "District" }));
  return <Slot label={now.at(-1) ?? own} aria="Area" wide>{(close) => <>{cut && <p className="hint">{cut}</p>}<Choices search value={now.join("|")} options={list && [{ key: "", label: cap(own), plain: "Everything this role can see" }, ...list]} onPick={(k) => { close(); onPick(!k ? [] : k.startsWith("lga:") ? [{ dimension: "lga", op: "eq", value: k.slice(4) }] : areaFilters(k)); }} /></>}</Slot>;
}
