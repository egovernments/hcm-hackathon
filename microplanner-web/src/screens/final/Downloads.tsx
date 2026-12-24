// The files of the final plan, and the printout.

import { useState } from "react";
import { api } from "../../api/client";
import type { PlanOutput } from "../../api/types";
import { ErrorNote, useAction } from "../../components/ui";
import { plural, when } from "../../labels";

const FORMAT: Record<string, string> = { xlsx: "Excel workbook", package_json: "Plan package (JSON)" };

export function Downloads({
  planId,
  outputs,
  printing,
  onPrint,
}: {
  planId: string;
  outputs: PlanOutput[];
  printing: boolean;
  onPrint: () => void;
}) {
  const [saved, setSaved] = useState<string | null>(null);
  const action = useAction();
  const newest = outputs[0]?.version;
  const current = outputs.filter((o) => o.version === newest);

  const download = async (o: PlanOutput) => {
    const name = await action.run(() => api.downloadOutput(planId, o.id));
    if (name) setSaved(name);
  };

  return (
    <div className="c pad">
      <h2>Download and print</h2>
      {current.map((o) => (
        <div key={o.id} className="row tight divided">
          <span className="grow">
            <strong>{FORMAT[o.format] ?? o.format}</strong>
            <span className="muted small">
              {" "}
              · version {o.version} · {when(o.created_at)}
            </span>
          </span>
          <button className="s" disabled={action.busy} onClick={() => void download(o)}>
            Download
          </button>
        </div>
      ))}
      <div className="row tight divided">
        <span className="grow">
          <strong>Printed plan</strong>
          <span className="muted small"> · summary, map and a sheet for each site</span>
        </span>
        <button className="s" disabled={printing} onClick={onPrint}>
          {printing ? "Preparing…" : "Print / PDF"}
        </button>
      </div>
      <ErrorNote error={action.error} />
      {saved && <p className="up small flush">Saved {saved}</p>}
      {outputs.length > current.length && (
        <p className="muted small flush">
          Earlier versions are kept: {plural(outputs.length - current.length, "file")}.
        </p>
      )}
    </div>
  );
}
