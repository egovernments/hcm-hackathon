import React from "react";
import { api } from "../api";
import { pct, useLoad } from "../screen";
import { DataTable, EmptyState, Meter, Section } from "../components/parts";

const Supply = () => {
  const { data: facilities } = useLoad(() => api("/facilities"), [], { every: 20000 });
  if (!facilities) return <p className="idel-loading" role="status">Loading…</p>;
  return (
    <div>
      <p className="idel-muted">Stock at each pick-up point, and how much of it the current plan has already set aside for visits.</p>
      {facilities.map((f) => (
        <Section key={f.id} title={f.name}>
          <p className="idel-small idel-muted">
            {f.kind || "Facility"} · grid cell {f.cell}
            {f.location_estimated ? " · position estimated from the households it serves, because HCM holds no location for it" : ""}
          </p>
          <DataTable
            heads={["Product", { label: "In stock", num: true }, { label: "Set aside", num: true }, { label: "Left", num: true }, "Share set aside"]}
            empty="No stock recorded." caption={`Stock at ${f.name}`}
            rows={f.stock.map((s) => {
              const share = s.available ? Math.min(1, s.reserved / s.available) : 0;
              const left = Math.max(0, s.available - s.reserved);
              const row = [s.product, s.available, s.reserved, <span className={left === 0 ? "idel-strong" : undefined}>{left}</span>,
                <div>
                  <div style={{ minWidth: 120 }}><Meter share={share} reserved={share >= 1} /></div>
                  <span className={`idel-small ${share >= 1 ? "idel-strong" : "idel-muted"}`}>
                    {share >= 1 ? "All set aside: more requests for this will be short of stock" : pct(share)}
                  </span>
                </div>];
              row.key = s.product;
              return row;
            })} />
        </Section>
      ))}
      {facilities.length ? null : <EmptyState text="No pick-up points in this area." />}
    </div>
  );
};

export default Supply;
