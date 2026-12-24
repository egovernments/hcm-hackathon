import { useState } from "react";
import type { Candidate, CollectArea, PersonChoice } from "../../api/collectTypes";
import { SOURCES } from "../../lib/collect";
import { humanize } from "../../labels";

/** Who answers for a health area. Shown as text; to change it: one of the people we know, or another name. */
export function PersonChooser({
  area,
  candidates,
  busy,
  onChoose,
}: {
  area: CollectArea;
  candidates: Candidate[];
  busy: boolean;
  onChoose: (choice: PersonChoice) => void;
}) {
  const needed = !area.person_name || area.said_not_mine;
  const [changing, setChanging] = useState(needed);
  const [name, setName] = useState("");
  if (!changing)
    return (
      <div className="row tight">
        <span className="grow">
          <strong>{area.person_name}</strong>
          {area.person_source && <span className="muted small block">{SOURCES[area.person_source]}</span>}
        </span>
        <button className="q" onClick={() => setChanging(true)}>
          Change
        </button>
      </div>
    );
  const others = candidates.filter((c) =>
    c.hcm_user_id ? c.hcm_user_id !== area.person_hcm_id : c.name !== area.person_name,
  );
  const typed = name.trim();
  return (
    <div className="stack tight">
      {others.map((c) => (
        <button
          key={c.hcm_user_id ?? c.name}
          className="s block person"
          disabled={busy}
          onClick={() => onChoose(c.hcm_user_id ? { hcm_user_id: c.hcm_user_id } : { person_name: c.name })}
        >
          {c.name}
          <span className="muted small light block">
            {[...c.roles.map((r) => humanize(r.toLowerCase())), SOURCES[c.source]].join(" · ")}
          </span>
        </button>
      ))}
      <form
        className="row tight type-name"
        onSubmit={(e) => {
          e.preventDefault();
          if (typed) onChoose({ person_name: typed });
        }}
      >
        <input
          className="i grow"
          aria-label={`Person for ${area.boundary_name}`}
          placeholder={others.length ? "Or type another name" : "Name"}
          value={name}
          maxLength={200}
          onChange={(e) => setName(e.target.value)}
        />
        <button className="s" disabled={busy || !typed}>
          Save
        </button>
      </form>
      {!needed && (
        <div className="row tight">
          <button className="q" onClick={() => setChanging(false)}>
            Cancel
          </button>
          <button className="q" disabled={busy} onClick={() => onChoose({ person_name: null })}>
            Take this person off
          </button>
        </div>
      )}
      {area.token && <p className="muted small flush">Another person gets a new link. The old one stops working.</p>}
    </div>
  );
}
