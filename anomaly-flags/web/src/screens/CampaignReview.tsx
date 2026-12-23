// An AI review of one campaign, only when the manager asks. It is always labelled, and the facts it used are one click away.
import { api } from "../api/client";
import type { CampaignReview } from "../api/types";
import { Chip, Disclosure, ErrorNote, Spinner, useAction, useLoad } from "../components/ui";
import { TONE } from "../lib/actions";

const ATTENTION: Record<CampaignReview["attention"], { text: string; tone: "red" | "amber" | "green" }> = {
  HIGH: { text: "Needs attention now", tone: "red" },
  MEDIUM: { text: "Needs some attention", tone: "amber" },
  LOW: { text: "Little attention needed", tone: "green" },
};
const WHY_NOT: Record<string, string> = {
  ai_not_allowed_for_this_data: "AI review is not switched on for HCM data.",
  ai_paused: "AI review is paused after repeated problems. Try again in a few minutes.",
  ai_budget: "Today's AI limit is used up.",
};

function Cites({ ids }: { ids: string[] }) {
  return <span className="muted small"> ({ids.join(", ")})</span>;
}

function Review({ r }: { r: CampaignReview }) {
  return (
    <>
      <p className="note small">
        <b>Written with AI</b> from the totals on this page. The numbers were checked against the facts below. It can
        still be wrong, so find out the cause before you act.
      </p>
      <p className="lead">
        <Chip tone={ATTENTION[r.attention].tone}>{ATTENTION[r.attention].text}</Chip> {r.summary.text}
        <Cites ids={r.summary.cites} />
      </p>
      <h3>Improve first</h3>
      <ol className="actions">
        {r.actions.map((a, i) => (
          <li key={i}>
            <div className="row tight">
              <b>
                {i + 1}. {a.title}
              </b>
              <Chip tone={TONE[a.kind]}>{a.kind}</Chip>
            </div>
            <p>
              {a.how} <span className="muted">{a.why}</span>
              <Cites ids={a.cites} />
            </p>
          </li>
        ))}
      </ol>
      <h3>Find out before you act</h3>
      <ul>
        {r.checks.map((c, i) => (
          <li key={i}>
            {c.text}
            <Cites ids={c.cites} />
          </li>
        ))}
      </ul>
      <Disclosure summary="The facts AI used">
        {r.facts.map((f) => (
          <p key={f.id}>
            <b>{f.id}</b> {f.statement}
          </p>
        ))}
        {r.not_known.map((t) => (
          <p key={t} className="muted">
            {t}
          </p>
        ))}
      </Disclosure>
    </>
  );
}

/** `figures` changes when the campaign's flags do; the engine then has no review for the new figures. */
export function CampaignReviewPanel({ campaign, figures }: { campaign: string; figures: number }) {
  const q = useLoad(() => api.campaignReview(campaign), [campaign], figures);
  const ask = useAction();
  const run = () => void ask.run(() => api.askCampaignReview(campaign)).then((ok) => ok && q.reload());
  if (!q.data) return q.error ? <ErrorNote error={q.error} onRetry={() => void q.reload()} /> : null;
  const { available, reason, review } = q.data;
  const why = WHY_NOT[reason ?? ""];
  return (
    <div className="aireview">
      {review && <Review r={review} />}
      {ask.busy ? (
        <Spinner label="Claude is reading the totals. This takes about 15 seconds." />
      ) : (
        available && (
          <button className="s" onClick={run}>
            {review ? "Review again with AI" : "Review this campaign with AI"}
          </button>
        )
      )}
      {!available && why && <p className="muted small">{why}</p>}
      <ErrorNote error={ask.error} />
    </div>
  );
}
