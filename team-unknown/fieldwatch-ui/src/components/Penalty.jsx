// The penalty for not handling a flag in time. It goes to the field supervisor, never to the worker the flag
// is about: the missed time limit is a fact the engine recorded, while the flag itself proves nothing.
// A district supervisor or campaign manager gives it, once per flag. The flag's status does not change.

import { useState } from "react";
import { createPortal } from "react-dom";
import { Button, Field, Modal, Notice, useToast } from "./ui.jsx";
import { NO_PERSONAL_DETAILS } from "../utils/constants.js";
import { missedLimit } from "../utils/rights.js";
import { areaShort, formatDateTime } from "../utils/format.js";
import { usePenalize } from "../hooks/fieldwatch/index.js";
import { ApiError, isCode, notBuilt } from "../services/errors.js";

/** Beside the flag's status, once a penalty was given. */
export const PenalizedTag = ({ flag }) => (flag.penalty ? <span className="fw-tag penalized" title="The field supervisor got a penalty for the missed time limit">Penalized</span> : null);

function PenaltyDialog({ flag, tz, lateBy, onClose }) {
  const [comments, setComments] = useState("");
  const [error, setError] = useState(null);
  const penalize = usePenalize(flag.id);
  const toast = useToast();
  const missed = missedLimit(flag);

  const submit = async (e) => {
    e.preventDefault();
    if (penalize.isPending) return;
    setError(null);
    try {
      await penalize.mutateAsync({ flag, comments: comments.trim() });
      toast(`Penalty saved on flag #${flag.id}.`, "success");
      onClose();
    } catch (err) {
      setError(notBuilt(err) ? "The engine cannot save penalties yet, so nothing was saved."
        : isCode(err, "DUPLICATE_PENALTY") ? "Someone already gave a penalty for this flag, so yours was not saved."
        : err instanceof ApiError ? err.message : "Could not save. Check your connection and try again.");
    }
  };

  return (
    <Modal
      title="Give a penalty"
      description={`To the field supervisor of ${flag.areaName || areaShort(flag.areaPath)}, not to the worker.`}
      onClose={onClose}
      footer={
        <>
          <Button label="Cancel" onClick={onClose} />
          <Button variation="primary" type="submit" form="fw-penalty" label={penalize.isPending ? "Saving…" : "Submit penalty"} disabled={penalize.isPending} />
        </>
      }
    >
      <form id="fw-penalty" onSubmit={submit} noValidate>
        {error && <Notice tone="error">{error}</Notice>}
        <p className="fw-penalty-why"><b>Why:</b> {lateBy ? `${lateBy}.` : missed.text}{missed.dueAt && <> The limit was {formatDateTime(missed.dueAt, tz)}.</>}</p>
        <Field label="Comment" hint={`Optional. Up to 500 characters. ${NO_PERSONAL_DETAILS}`}>
          {(props) => <textarea {...props} className="fw-textarea" maxLength={500} value={comments} onChange={(e) => setComments(e.target.value)} />}
        </Field>
        <p className="fw-small fw-muted">It is kept in the flag's history and cannot be taken back.</p>
      </form>
    </Modal>
  );
}

/** Below "Reported": the penalty that was given, or the button to give one. */
export function Penalty({ flag, tz, lateBy, canGive }) {
  const [open, setOpen] = useState(false);
  const given = flag.penalty;
  if (given) {
    return (
      <div className="fw-penalty" role="group" aria-label="Penalty">
        <h3>Penalty given</h3>
        <p>To {given.supervisorName || "the field supervisor"}{given.givenByName && ` by ${given.givenByName}`}, {formatDateTime(given.givenAt, tz)}</p>
        {given.comments && <p className="note">{given.comments}</p>}
      </div>
    );
  }
  if (!canGive) return null;
  return (
    <div className="fw-penalty">
      <Button label="Penalize" aria-haspopup="dialog" onClick={() => setOpen(true)} />
      {/* On the body: the card sits in a sticky column, which would keep the dialog under the page header. */}
      {open && createPortal(<PenaltyDialog flag={flag} tz={tz} lateBy={lateBy} onClose={() => setOpen(false)} />, document.body)}
    </div>
  );
}
