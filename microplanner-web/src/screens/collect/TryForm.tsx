import { useEffect, useRef, useState } from "react";
import type { Answers, AskedVillage, Layout } from "../../api/collectTypes";
import { FormParts } from "../fill/FormParts";

// Invented; the person in the field sees the villages of their own health area.
const VILLAGES: AskedVillage[] = ["Village 1", "Village 2", "Village 3"].map((name) => ({
  code: name,
  name,
  last_people: null,
}));
const NOTHING: Answers = { sites: [{ name: "School" }], villages: {}, new_villages: [], empty: [] };
const WARNING_PERCENT = 50;

/** Opens the real form over the page, in its real size, to try it out. What is typed goes nowhere. */
export function TryForm({ layout }: { layout: Layout }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="s" onClick={() => setOpen(true)}>
        Try the form
      </button>
      {open && <Opened layout={layout} onClose={() => setOpen(false)} />}
    </>
  );
}

function Opened({ layout, onClose }: { layout: Layout; onClose: () => void }) {
  const [answers, setAnswers] = useState(NOTHING);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog ref={dialog} className="try-form" aria-label="Try the form" onClose={onClose}>
      <div className="try-bar">
        <span className="grow">This is what they see. Nothing you type here is kept.</span>
        <button type="button" className="s" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </div>
      <div className="fill-page">
        <h1>Their health area</h1>
        <p className="lead">Hello! Please send this form by the day you choose.</p>
        <FormParts
          layout={layout}
          villages={VILLAGES}
          answers={answers}
          warningPercent={WARNING_PERCENT}
          onChange={setAnswers}
          status={<span className="muted">Only a try: nothing is saved.</span>}
          send={(problems) => (
            <div className="c pad">
              <h2>{problems.length ? "Here they see what is missing" : "Ready to send"}</h2>
              <p>Here they check their answers and send them to you.</p>
              <button type="button" className="b" disabled>
                Send my answer
              </button>
            </div>
          )}
          onPart={() => dialog.current?.scrollTo?.({ top: 0 })}
        />
      </div>
    </dialog>
  );
}
