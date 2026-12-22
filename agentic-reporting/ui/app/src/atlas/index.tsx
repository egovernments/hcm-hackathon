// The Data part on its own: map, list and the page for one thing. Copy this folder; it needs React, d3-delaunay,
// lucide-react and the shared tokens, and nothing else from Atlas.
import { useEffect, useMemo, useRef, useState } from "react";
import { ListView, MapView, useCounts, type Ask } from "./MapView";
import { ThingPanel, type ThingProps } from "./ThingPanel";
import { build, forCampaignType, forRoleModel } from "./model";

export type DataExplorerProps = {
  pack: any; // GET /api/campaign
  catalogue: any; // app/catalogue/catalogue.json
  campaign: { name: string; type?: string }; // type "SMC" or "ITN" leaves out numbers made for the other kind
  role: string; // "partner" sees partner-safe things only
  /** Runs one question for this campaign and this person's area. Rows of text: the split, the number, then the record count. */
  ask?: Ask;
  selected?: string; onSelect: (thing?: string) => void;
  view?: "map" | "list"; detail?: boolean;
} & Pick<ThingProps, "onMeasure" | "onReport" | "onCombine" | "onMap" | "onStartReport">;

export function DataExplorer({ pack, catalogue, campaign, role, ask, selected, onSelect, view = "map", detail = false, ...act }: DataExplorerProps) {
  const m = useMemo(() => forCampaignType(forRoleModel(build(pack, catalogue), role), campaign.type), [pack, catalogue, role, campaign.type]);
  const counts = useCounts(m, ask, role === "partner"), lit = useMemo(() => (selected ? { focus: selected, words: true } : {}), [selected]), side = useRef<HTMLElement>(null), [, painted] = useState(0);
  useEffect(() => { side.current?.scrollTo(0, 0); painted((x) => x + 1); }, [selected]);
  return <div className={`atlas-data ${selected ? "has-thing" : ""}`}>
    <section aria-label="What was recorded">{view === "map" ? <MapView m={m} counts={counts} lit={lit} onPick={onSelect} pickLabel="Open" /> : <ListView m={m} counts={counts} lit={lit} onPick={onSelect} detail={detail} />}</section>
    {selected && <aside ref={side} aria-label="Details"><button type="button" className="quiet close" onClick={() => onSelect()}>Close</button><ThingPanel key={selected} {...{ m, counts, detail, ask }} k={selected} campaign={campaign.name} onPick={onSelect} onHome={() => onSelect()} {...act} /></aside>}
  </div>;
}
export { ListView, MapView, ThingPanel, useCounts, type Ask, type ThingProps };
export * from "./model";
