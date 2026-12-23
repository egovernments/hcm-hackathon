// One distribution site: its numbers and cost, its access and depot, where it is, and the villages it serves.

import { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { Location } from "../../api/types";
import { PREVIEW_REASON } from "../../components/ChangePreview";
import { useCurrency } from "../../components/Currency";
import { Chip } from "../../components/ui";
import { FACT_SOURCE_WORDS, factSource } from "../../lib/facts";
import { COST_FIELDS, formatMoney } from "../../lib/money";
import { codeLabel, formatNumber, plural } from "../../labels";
import { RemoveSite, SitePlace, VillageActions } from "./PlanEdits";
import { VehicleOptions } from "./VehicleOptions";

type OnNumber = (locationId: string, field: string) => void;
type Changed = (what: string) => Promise<void>;

/** A number that opens "where does this come from?". ✎ marks a value a person changed. */
function N({ place, field, onNumber }: { place: Location; field: string; onNumber: OnNumber }) {
  const n = place.numbers[field];
  const currency = useCurrency();
  if (!n) return <span className="muted">—</span>;
  const money = COST_FIELDS.includes(field) && typeof n.final_value === "number";
  return (
    <button
      className="n"
      onClick={() => onNumber(place.id, field)}
      title={n.chosen === "user" ? "Your change" : undefined}
    >
      {money ? formatMoney(n.final_value as number, currency) : formatNumber(n.final_value)}
      {n.chosen === "user" && " ✎"}
    </button>
  );
}

/** A fact with where it comes from: "Dirt road (assumed: nobody said)". Click to see it or correct it. */
function Fact({ place, field, unit, onNumber }: { place: Location; field: string; unit?: string; onNumber: OnNumber }) {
  const source = factSource(field, place.numbers[field]);
  if (!source) return <span className="muted">not known</span>;
  return (
    <>
      <N place={place} field={field} onNumber={onNumber} />
      {unit && ` ${unit}`}{" "}
      <span className={source === "assumed" ? "small amber-text" : "muted small"}>({FACT_SOURCE_WORDS[source]})</span>
    </>
  );
}

/** "1 team", "2 teams": the word after a number of this place. */
function word(place: Location, field: string, one: string): string {
  return place.numbers[field]?.final_value === 1 ? one : `${one}s`;
}

export interface SiteCardProps {
  planId: string;
  site: Location;
  /** Every site of the plan: where a village can move to. */
  sites: Location[];
  /** Every village of the plan: where a site can stand. */
  allVillages: Location[];
  /** The villages of this site to show (all, or those a search found). */
  villages: Location[];
  /** A search found the site by one of its villages: show them. */
  expand?: boolean;
  /** The HCM code of the site's health area. */
  areaCode?: string | null;
  editable: boolean;
  onNumber: OnNumber;
  onChanged: Changed;
}

export function SiteCard({
  planId,
  site,
  sites,
  allVillages,
  villages,
  expand = false,
  areaCode = null,
  editable,
  onNumber,
  onChanged,
}: SiteCardProps) {
  const [open, setOpen] = useState(expand);
  const [vehicles, setVehicles] = useState(false);
  useEffect(() => {
    if (expand) setOpen(true);
  }, [expand]);
  const vehicle = site.numbers.transport_mode?.final_value;
  const served = allVillages.filter((v) => v.served_by_id === site.id).length;
  return (
    <div className="c site">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="row site-head">
        <span className="site-mark" />
        <span className="grow">
          <strong className="block">
            {site.name} {site.is_temporary && <Chip tone="amber">Camp</Chip>}{" "}
            {site.added_by && <Chip tone="blue">Added by you</Chip>}
          </strong>
          <span className="muted small">
            {site.parent_name} · {plural(served, "village")} · {codeLabel(String(vehicle ?? ""))}
          </span>
        </span>
        <span className="link">{open ? "Hide" : "Villages"}</span>
      </button>
      <div className="row small site-numbers">
        <span>
          <N place={site} field="population" onNumber={onNumber} /> people
        </span>
        <span>
          <N place={site} field="households" onNumber={onNumber} /> households
        </span>
        <span>
          <N place={site} field="nets" onNumber={onNumber} /> nets
        </span>
        <span>
          <N place={site} field="bales" onNumber={onNumber} /> bales
        </span>
        <span>
          <N place={site} field="teams" onNumber={onNumber} /> {word(site, "teams", "team")} ·{" "}
          <N place={site} field="agents" onNumber={onNumber} /> {word(site, "agents", "distributor")}
        </span>
        <span>
          <N place={site} field="days" onNumber={onNumber} /> {word(site, "days", "day")}
        </span>
        <span>
          <N place={site} field="trips" onNumber={onNumber} /> {word(site, "trips", "trip")} by{" "}
          <N place={site} field="transport_mode" onNumber={onNumber} />
        </span>
        {site.numbers.team_days && (
          <span>
            <N place={site} field="team_days" onNumber={onNumber} /> team days
          </span>
        )}
      </div>
      {site.numbers.total_cost && (
        <div className="row small site-numbers">
          <span>
            Cost <N place={site} field="total_cost" onNumber={onNumber} />
          </span>
          <span className="muted">
            transport <N place={site} field="transport_cost" onNumber={onNumber} /> · staff{" "}
            <N place={site} field="staff_cost" onNumber={onNumber} /> · nets{" "}
            <N place={site} field="commodity_cost" onNumber={onNumber} />
          </span>
        </div>
      )}
      {(site.numbers.access || site.numbers.depot_distance_km) && (
        <div className="row small site-numbers">
          <span>
            Access: <Fact place={site} field="access" onNumber={onNumber} />
          </span>
          <span>
            Depot <Fact place={site} field="depot_distance_km" unit="km away" onNumber={onNumber} />
          </span>
          <button className="q small" aria-expanded={vehicles} onClick={() => setVehicles(!vehicles)}>
            {vehicles ? "Hide the vehicles" : "Vehicle options"}
          </button>
        </div>
      )}
      {vehicles && (
        <div className="site-section rise">
          <VehicleOptions
            planId={planId}
            siteId={site.id}
            choice={
              editable
                ? {
                    preview: async (v) =>
                      (await api.previewNumber(planId, site.id, "transport_mode", { value: v, reason: PREVIEW_REASON }))
                        .totals,
                    confirm: async (v, reason) => {
                      await api.changeNumber(planId, site.id, "transport_mode", { value: v, reason });
                      await onChanged(`${site.name}: vehicle = ${codeLabel(v).toLowerCase()}`);
                      return true;
                    },
                  }
                : undefined
            }
          />
        </div>
      )}
      {editable && (
        <div className="site-section">
          <SitePlace planId={planId} site={site} villages={allVillages} areaCode={areaCode} onChanged={onChanged} />
        </div>
      )}
      {open && (
        <VillageTable
          planId={planId}
          villages={villages}
          sites={sites}
          editable={editable}
          onNumber={onNumber}
          onChanged={onChanged}
        />
      )}
      {open && villages.length < served && (
        <p className="muted small site-section">
          {villages.length} of {served} villages match the search.
        </p>
      )}
      {open && served === 0 && (
        <div className="small rise site-section">
          <span className="muted">Serves no village yet. Move a village here, or add one.</span>{" "}
          {editable && site.added_by && <RemoveSite planId={planId} site={site} onChanged={onChanged} />}
        </div>
      )}
    </div>
  );
}

function VillageTable({
  planId,
  villages,
  sites,
  editable,
  onNumber,
  onChanged,
}: {
  planId: string;
  villages: Location[];
  sites: Location[];
  editable: boolean;
  onNumber: OnNumber;
  onChanged: Changed;
}) {
  if (!villages.length) return null;
  const typed = villages.some((v) => v.numbers.residence_type); // plans made before L9 have no area type
  return (
    <table className="t rise site-section">
      <thead>
        <tr>
          <th>Village</th>
          <th className="r">People</th>
          <th className="r">Households</th>
          <th className="r">Nets</th>
          <th className="r">Distance (km)</th>
          {typed && <th>Area type</th>}
          <th>HCM</th>
          {editable && <th />}
        </tr>
      </thead>
      <tbody>
        {villages.map((v) => (
          <tr key={v.id}>
            <td>
              {v.name} {v.added_by && <Chip tone="blue">Added</Chip>} {v.moved_by && <Chip tone="blue">Moved</Chip>}
              {Object.entries(v.extras).map(([label, value]) => (
                <span key={label} className="muted small block">
                  {label}: {String(value)}
                </span>
              ))}
            </td>
            <td className="r">
              <N place={v} field="population" onNumber={onNumber} />
            </td>
            <td className="r">
              <N place={v} field="households" onNumber={onNumber} />
            </td>
            <td className="r">
              <N place={v} field="nets" onNumber={onNumber} />
            </td>
            <td className="r">
              <N place={v} field="distance_to_site_km" onNumber={onNumber} />
            </td>
            {typed && (
              <td>
                <Fact place={v} field="residence_type" onNumber={onNumber} />
              </td>
            )}
            <td>
              {v.boundary_code ? (
                <span className="muted small">{v.boundary_code}</span>
              ) : (
                <Chip tone="amber">Not in HCM</Chip>
              )}
            </td>
            {editable && (
              <td className="r">
                <VillageActions planId={planId} village={v} sites={sites} onChanged={onChanged} />
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
