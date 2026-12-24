import { useState } from "react";
import { collectApi } from "../../api/collect";
import type { CollectArea, Round } from "../../api/collectTypes";
import type { Microplan } from "../../api/types";
import { ErrorNote, useAction } from "../../components/ui";
import { when } from "../../labels";

interface Props {
  plan: Microplan;
  area: CollectArea;
  /** The newest answer. */
  round: Round;
  onDone: () => Promise<void>;
}

/** What the planner can do with the newest answer now: decide, or once it is accepted only open it again. */
export function Decide({ plan, area, round, onDone }: Props) {
  const [writing, setWriting] = useState(false);
  const action = useAction();
  const run = async (decide: () => Promise<CollectArea>) => {
    if (!(await action.run(decide))) return;
    setWriting(false);
    await onDone();
  };
  const isAccepted = area.state === "accepted";
  const isFinal = plan.status === "final";
  if (!isAccepted && area.state !== "submitted") return null;
  if (!isAccepted && isFinal)
    return <p className="note info">The plan is final. Open it again before you decide about this answer.</p>;
  return (
    <div className="gap-above">
      {isAccepted && (
        <div className="note ok">
          <strong>This answer is accepted{round.decided_at && <>, {when(round.decided_at)}</>}.</strong>{" "}
          {area.in_plan ? "It is in the plan." : "It goes into the plan when you make it."} Nothing more to do here.
        </div>
      )}
      <ErrorNote error={action.error} />
      {writing ? (
        <Comment
          isAccepted={isAccepted}
          person={area.person_name}
          busy={action.busy}
          onSend={(comment) => void run(() => collectApi.sendBack(plan.id, area.id, comment))}
          onCancel={() => setWriting(false)}
        />
      ) : isAccepted ? (
        !isFinal && (
          <button className="q" onClick={() => setWriting(true)}>
            Found a mistake? Ask for a correction
          </button>
        )
      ) : (
        <div className="row">
          <button
            className="b"
            disabled={action.busy}
            onClick={() => void run(() => collectApi.accept(plan.id, area.id))}
          >
            Accept this answer
          </button>
          <button className="s" disabled={action.busy} onClick={() => setWriting(true)}>
            Send it back…
          </button>
        </div>
      )}
    </div>
  );
}

function Comment({
  isAccepted,
  person,
  busy,
  onSend,
  onCancel,
}: {
  isAccepted: boolean;
  person: string | null;
  busy: boolean;
  onSend: (comment: string) => void;
  onCancel: () => void;
}) {
  const [comment, setComment] = useState("");
  return (
    <div className="c pad gap-above">
      {isAccepted && (
        <p>
          <strong>This answer is then not accepted any more.</strong> {person ?? "The person"} corrects it and sends it
          again. Until you accept it again, this health area is left out when you make the plan.
        </p>
      )}
      <label className="f">
        What should they look at again?{" "}
        <span className="hint">They see this above their form and use the same link.</span>
        <textarea
          className="i"
          autoFocus
          value={comment}
          maxLength={500}
          onChange={(e) => setComment(e.target.value)}
        />
      </label>
      <div className="row">
        <button className="b" disabled={!comment.trim() || busy} onClick={() => onSend(comment.trim())}>
          {isAccepted ? "Ask for a correction" : "Send it back"}
        </button>
        <button className="q" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
