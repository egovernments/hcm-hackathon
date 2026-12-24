// What one site needs, on one sheet: the numbers in a sentence, and its villages.

import { useState } from "react";
import type { Location } from "../../api/types";
import { useCurrency } from "../../components/Currency";
import { formatMoney } from "../../lib/money";
import { codeLabel, formatNumber, plural } from "../../labels";

const value = (place: Location, field: string): number => {
  const v = place.numbers[field]?.final_value;
  return typeof v === "number" ? v : 0;
};

export function SiteSheets({ places }: { places: Location[] }) {
  const sites = places.filter((p) => p.level === "site");
  const [id, setId] = useState(sites[0]?.id ?? "");
  const site = sites.find((s) => s.id === id) ?? sites[0];
  if (!site) return <p className="muted">The plan has no site.</p>;
  return (
    <div className="stack">
      <label className="row tight">
        Site
        <select className="i auto" value={site.id} onChange={(e) => setId(e.target.value)}>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
              {s.parent_name ? ` (${s.parent_name})` : ""}
            </option>
          ))}
        </select>
      </label>
      <SiteSheet site={site} places={places} />
    </div>
  );
}

export function SiteSheet({ site, places }: { site: Location; places: Location[] }) {
  const currency = useCurrency();
  const villages = places.filter((p) => p.level === "settlement" && p.served_by_id === site.id);
  const vehicle = codeLabel(String(site.numbers.transport_mode?.final_value ?? "")).toLowerCase();
  const cost = site.numbers.total_cost?.final_value;
  return (
    <div className="c pad sheet">
      <h2>{site.name}</h2>
      <p>
        {formatNumber(value(site, "population"))} people need {plural(value(site, "nets"), "net")}, in{" "}
        {plural(value(site, "bales"), "bale")}. The bales come in {plural(value(site, "trips"), "trip")}
        {vehicle && ` by ${vehicle}`}. {plural(value(site, "teams"), "team")} with{" "}
        {plural(value(site, "agents"), "distributor")} for {plural(value(site, "days"), "day")}.
        {typeof cost === "number" && ` Cost: ${formatMoney(cost, currency)}.`}
      </p>
      <div className="scroll">
        <table className="t">
          <thead>
            <tr>
              <th>Village</th>
              <th className="r">People</th>
              <th className="r">Nets</th>
            </tr>
          </thead>
          <tbody>
            {villages.map((v) => (
              <tr key={v.id}>
                <th scope="row">{v.name}</th>
                <td className="r">{formatNumber(value(v, "population"))}</td>
                <td className="r">{formatNumber(value(v, "nets"))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
