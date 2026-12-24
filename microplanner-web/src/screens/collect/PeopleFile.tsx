import { useState } from "react";
import { collectApi } from "../../api/collect";
import type { ImportedPeople } from "../../api/collectTypes";
import type { Microplan } from "../../api/types";
import { ErrorNote, useAction } from "../../components/ui";
import { plural } from "../../labels";

/** For many health areas without a person: fill in the names in Excel. */
export function PeopleFile({
  plan,
  missing,
  onDone,
}: {
  plan: Microplan;
  missing: number;
  onDone: () => Promise<void>;
}) {
  const [result, setResult] = useState<ImportedPeople | null>(null);
  const action = useAction();
  const upload = async (file: File) => {
    const imported = await action.run(() => collectApi.uploadPeople(plan.id, file));
    setResult(imported ?? null);
    if (imported) await onDone();
  };
  if (missing === 0 && !result?.problems.length) return null;
  return (
    <div className="small">
      {missing > 0 && (
        <div className="row tight">
          <span className="muted">Names for the {missing === 1 ? "one" : missing} without a person, from Excel:</span>
          <button
            className="q"
            disabled={action.busy}
            onClick={() => void action.run(() => collectApi.downloadPeople(plan.id))}
          >
            Get the list
          </button>
          <label className="q row tight" style={{ cursor: "pointer" }}>
            Add the filled list
            <input
              type="file"
              accept=".xlsx"
              className="hidden-file"
              disabled={action.busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = ""; // the same file can be chosen again
                if (file) void upload(file);
              }}
            />
          </label>
        </div>
      )}
      <ErrorNote error={action.error} />
      {result && (
        <div className={`note ${result.problems.length ? "" : "ok"}`} role="status">
          {plural(result.assigned, "person", "people")} changed.
          {result.problems.length > 0 && (
            <ul className="list">
              {result.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
