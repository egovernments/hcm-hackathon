// "Change something yourself": every way to change the plan that no question asked about.

import { useState } from "react";
import type { Location } from "../../api/types";
import { filterSites, type SiteFilter } from "../../lib/filters";
import { plural } from "../../labels";
import { BuildingsPanel } from "../plan/Buildings";
import { ShowMore, SiteSearch, useShown } from "../plan/Filters";
import { NumberDrawer } from "../plan/NumberDrawer";
import { OutsideData } from "../plan/OutsideData";
import { AddPlace } from "../plan/PlanEdits";
import type { PlanData } from "../plan/planData";
import { RatesPanel } from "../plan/RatesPanel";
import { SiteCard } from "../plan/SiteCard";

const ofLevel = (places: Location[], level: Location["level"]) => places.filter((p) => p.level === level);

export function OwnChanges({
  planId,
  data,
  version,
  onChanged,
}: {
  planId: string;
  data: PlanData;
  version: number;
  onChanged: (what: string) => Promise<void>;
}) {
  const [filter, setFilter] = useState<SiteFilter>({ query: "", areaId: "" });
  const [shown, more] = useShown(10, JSON.stringify(filter));
  const [drawer, setDrawer] = useState<{ locationId: string; field: string } | null>(null);
  const sites = ofLevel(data.places, "site");
  const villages = ofLevel(data.places, "settlement");
  const areas = ofLevel(data.places, "health_area");
  const matches = filterSites(sites, villages, filter);

  return (
    <div className="cols">
      <div className="main stack">
        <p className="muted flush">Click an underlined number to change it.</p>
        <SiteSearch value={filter} onChange={setFilter} areas={areas} />
        {matches.length < sites.length && (
          <p className="muted small flush">
            {matches.length ? `${plural(matches.length, "site")} of ${sites.length}` : "No site or village matches."}
          </p>
        )}
        {matches.slice(0, shown).map(({ site, villages: found, byVillage }) => (
          <SiteCard
            key={site.id}
            planId={planId}
            site={site}
            sites={sites}
            allVillages={villages}
            villages={found}
            expand={byVillage}
            areaCode={areas.find((a) => a.id === site.parent_id)?.boundary_code ?? null}
            editable
            onNumber={(locationId, field) => setDrawer({ locationId, field })}
            onChanged={onChanged}
          />
        ))}
        <ShowMore shown={shown} total={matches.length} onMore={more} noun="site" />
        <AddPlace planId={planId} areas={areas} sites={sites} villages={villages} onChanged={onChanged} />
      </div>
      <aside className="side stack">
        <RatesPanel planId={planId} rates={data.rates} areas={areas} editable onChanged={onChanged} />
        <OutsideData planId={planId} editable version={version} onChanged={onChanged} />
        <BuildingsPanel planId={planId} editable version={version} onChanged={onChanged} />
      </aside>
      {drawer && (
        <NumberDrawer
          planId={planId}
          locationId={drawer.locationId}
          field={drawer.field}
          vehicles={data.vehicles}
          editable
          onClose={() => setDrawer(null)}
          onChanged={onChanged}
        />
      )}
    </div>
  );
}
