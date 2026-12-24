import { api } from "../api/client";
import { BarList } from "../components/charts";
import { Chip, Empty, ErrorNote, Meter, Skeleton, useLoad } from "../components/ui";
import { ruleName } from "../lib/explain";
import { clock, humanize, num, pct } from "../lib/format";
import { SEVERITY } from "../labels";

export function Feedback() {
  const q = useLoad(() => api.feedback(), []);
  const any = q.data?.some((r) => r.raised > 0);
  return (
    <>
      <div className="row between spaced">
        <h1 className="flush">What we learned</h1>
        <span className="muted">How supervisors judged each rule, so thresholds can be tuned.</span>
      </div>
      <ErrorNote error={q.error} onRetry={() => void q.reload()} />
      {q.loading && !q.data && (
        <div className="c pad">
          <Skeleton lines={5} />
        </div>
      )}
      {q.data && !any && (
        <Empty title="Nothing to learn from yet">
          Once flags are raised and reviewed, each rule&apos;s dismissals and reasons appear here.
        </Empty>
      )}
      <div className="cardgrid">
        {q.data
          ?.filter((r) => r.raised > 0)
          .map((r) => (
            <article key={r.rule_id} className="c pad" aria-label={ruleName(r.rule_id)}>
              <div className="row between">
                <h2 className="flush">{ruleName(r.rule_id)}</h2>
                <Chip tone={SEVERITY[r.severity].tone}>{SEVERITY[r.severity].text}</Chip>
              </div>
              <div className="stats">
                <div>
                  <b>{num(r.raised)}</b>
                  <span className="muted small">raised</span>
                </div>
                <div>
                  <b>{num(r.reviewed)}</b>
                  <span className="muted small">reviewed</span>
                </div>
                <div>
                  <b>{num(r.dismissed)}</b>
                  <span className="muted small">dismissed</span>
                </div>
              </div>
              <div className="row tight">
                <Meter value={r.dismissal_rate ?? 0} tone={(r.dismissal_rate ?? 0) >= 50 ? "amber" : "green"} />
                <span className="small">
                  {r.dismissal_rate === null
                    ? "No flag has been reviewed yet"
                    : `${pct(r.dismissal_rate)} of reviewed flags dismissed`}
                </span>
              </div>
              {r.suggestion && (
                <p className="note small">
                  {r.suggestion} <a href="#/rules">Open the rules</a>
                </p>
              )}
              {Object.keys(r.reasons).length > 0 && (
                <>
                  <h3>Why they were dismissed</h3>
                  <BarList
                    rows={Object.entries(r.reasons).map(([k, v]) => ({ label: humanize(k), value: v }))}
                    colour="#c77700"
                  />
                </>
              )}
              {r.recent.length > 0 && (
                <>
                  <h3>Latest dismissals</h3>
                  <ul className="list small">
                    {r.recent.map((d, i) => (
                      <li key={i}>
                        {clock(d.ts_sim)} · {humanize(d.reason_code)} · {d.actor}
                        {d.note ? `: ${d.note}` : ""}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </article>
          ))}
      </div>
    </>
  );
}
