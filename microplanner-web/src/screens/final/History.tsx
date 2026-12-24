// The whole history of the plan: every change, by a person or by the engine, in order.

import type { ChangeLogEntry } from "../../api/types";
import { Chip } from "../../components/ui";
import { fieldLabel, when } from "../../labels";
import { formatValue } from "../../lib/format";

const COMMAND_WORDS: Record<string, string> = {
  create_microplan: "Plan created",
  set_form: "Form saved",
  finish_form: "Form finished",
  change_form: "Form opened again",
  set_collection: "Day and message for the field",
  assign_person: "Person for a health area",
  assign_people: "People taken from a list",
  new_link: "Link changed",
  submit_answer: "Answer sent",
  not_my_area: "Not the area of this person",
  accept_answer: "Answer accepted",
  send_back_answer: "Answer sent back",
  use_answers: "Answers put in the plan",
  receive_files: "File uploaded",
  change_status: "Status changed",
  map_column: "Columns read",
  map_value: "Values matched",
  confirm_mapping: "Sheet confirmed",
  ignore_sheet: "Sheet left out",
  resolve_boundary: "Places matched",
  decide_issue: "Question answered",
  undo_decision: "Answer taken back",
  restore_value: "Number put back",
  restore_rate: "Rate put back",
  restore_position: "Place put back",
  create_plan_from_ingest: "Plan built",
  set_override: "Number changed",
  choose_value: "Version chosen",
  set_assumption: "Rate changed",
  recalculate: "Recalculated",
  add_settlement: "Village added",
  add_site: "Site added",
  move_settlement: "Village moved",
  remove_place: "Place removed",
  load_reference_data: "Outside data loaded",
  remove_reference_data: "Outside data taken out",
  compare_sources: "Compared with outside data",
  finalise: "Final check",
  export: "Files made",
  fill_hcm_file: "HCM campaign file filled",
  set_position: "Place set",
  set_reference_sources: "Outside sources switched",
};

/** Who did it. A person in the field is not a user of HCM: only the health area is known here. */
function actor(entry: ChangeLogEntry): string {
  if (entry.actor_type === "user") return entry.actor_id;
  return entry.actor_type === "field" ? "the field, by a link" : entry.actor_type;
}

export function History({ log }: { log: ChangeLogEntry[] }) {
  return (
    <ul className="log c" style={{ padding: "4px 18px" }}>
      {[...log].reverse().map((e) => (
        <li key={e.seq}>
          <span className="seq">{e.seq}</span>
          <span className="grow">
            <strong>{COMMAND_WORDS[e.command] ?? e.command}</strong>
            {e.field && <> · {fieldLabel(e.field)}</>}:{" "}
            {e.before !== null && e.before !== undefined && <>{formatValue(e.before)} → </>}
            {formatValue(e.after)}
            {e.reason && <div className="muted">“{e.reason}”</div>}
          </span>
          <span className="muted small" style={{ textAlign: "right" }}>
            <Chip tone={e.actor_type === "user" ? "blue" : "grey"}>{actor(e)}</Chip>
            <div>{when(e.at)}</div>
          </span>
        </li>
      ))}
    </ul>
  );
}
