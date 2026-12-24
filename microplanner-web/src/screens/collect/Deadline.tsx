import { useState } from "react";
import { collectApi } from "../../api/collect";
import type { Collection } from "../../api/collectTypes";
import type { Microplan } from "../../api/types";
import { SaveNote } from "../../components/SaveNote";
import { ErrorNote } from "../../components/ui";
import { useAutosave } from "../../components/useAutosave";
import { dayInWords, timeLeft } from "../../lib/collect";

/** In the time zone of the user: "2026-12-24". */
function today(): string {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

interface Asked {
  day: string;
  message: string;
}

export function DeadlineLine({ deadline, onChange }: { deadline: string; onChange: () => void }) {
  return (
    <p className="flush">
      Answer by <strong>{dayInWords(deadline)}</strong> <span className="muted">({timeLeft(deadline)})</span>{" "}
      <button className="q" onClick={onChange}>
        Change
      </button>
    </p>
  );
}

/** One day and one message for everybody. Saved by itself. */
export function DeadlineForm({
  plan,
  collection,
  onSaved,
  onDone,
}: {
  plan: Microplan;
  collection: Collection;
  onSaved: (collection: Collection) => void;
  onDone: () => void;
}) {
  const [asked, setAsked] = useState<Asked>({ day: collection.deadline ?? "", message: collection.message ?? "" });
  const dayIsRight = (day: string) => day === (collection.deadline ?? "") || day >= today();
  const { state, error, flush } = useAutosave(asked, {
    saved: { day: collection.deadline ?? "", message: collection.message ?? "" },
    canSave: ({ day }) => dayIsRight(day),
    save: async ({ day, message }) =>
      onSaved(await collectApi.setCollection(plan.id, { deadline: day || null, message: message.trim() || null })),
  });
  const { day, message } = asked;
  const problem = !day
    ? collection.deadline
      ? "Choose a day. People have links already, so it can't be empty."
      : "Choose a day first: then everybody with a name gets a link."
    : dayIsRight(day)
      ? null
      : "Choose today or a later day.";
  return (
    <div className="c pad">
      <div className="cols">
        <label className="f flush" style={{ flex: "0 1 220px" }}>
          Answer by <span className="hint">One day for everybody.</span>
          <input
            className="i"
            type="date"
            min={today()}
            value={day}
            onChange={(e) => setAsked({ ...asked, day: e.target.value })}
            onBlur={() => void flush()}
          />
        </label>
        <label className="f flush" style={{ flex: "1 1 280px" }}>
          A word for everybody <span className="hint">You can leave this empty. It is above the form.</span>
          <input
            className="i"
            value={message}
            maxLength={500}
            onChange={(e) => setAsked({ ...asked, message: e.target.value })}
            onBlur={() => void flush()}
          />
        </label>
      </div>
      <div className="row gap-above">
        <span className="grow">
          {problem ? <span className="ask small">{problem}</span> : <SaveNote state={state} />}
        </span>
        {collection.deadline && !problem && (
          <button className="q" onClick={onDone}>
            Done
          </button>
        )}
      </div>
      <ErrorNote error={error} />
    </div>
  );
}
