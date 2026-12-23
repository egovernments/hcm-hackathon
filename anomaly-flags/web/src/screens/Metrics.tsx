import { api } from "../api/client";
import { BarList } from "../components/charts";
import { Chip, Disclosure, Empty, ErrorNote, Skeleton, useLoad } from "../components/ui";
import { minutes, num, pct, seconds } from "../lib/format";
import { ruleName } from "../lib/explain";

export function Metrics() {
  const q = useLoad(() => api.metrics(), []);
  const m = q.data;
  const synthetic = m?.data_class === "synthetic";
  return (
    <>
      <div className="row between spaced">
        <h1 className="flush">Results</h1>
        <span className="muted">
          How quickly signals are raised and handled, and how well they match what was planted.
        </span>
      </div>
      <ErrorNote error={q.error} onRetry={() => void q.reload()} />
      {q.loading && !m && (
        <div className="c pad">
          <Skeleton lines={5} />
        </div>
      )}
      {m && (
        <div className="stack">
          <section className="tiles" aria-label="Headline numbers">
            <div className="c tile">
              <span className="v">{num(m.flags_raised)}</span>
              <span className="d muted">flags raised</span>
            </div>
            <div className="c tile">
              <span className="v">{minutes(m.median_event_to_flag_min)}</span>
              <span className="d muted">typical time from event to flag</span>
            </div>
            <div className="c tile">
              <span className="v">{minutes(m.median_flag_to_closure_min_sim)}</span>
              <span className="d muted">
                typical time from flag to closure (replay time)
                {typeof m.median_flag_to_closure_sec_wall === "number"
                  ? `, ${seconds(m.median_flag_to_closure_sec_wall)} real`
                  : ""}
              </span>
            </div>
            <div className="c tile">
              <span className="v">{pct(m.dismissal_rate_pct)}</span>
              <span className="d muted">
                of finished flags were dismissed ({num(m.dismissed)} of {num(m.closed + m.dismissed)})
              </span>
            </div>
          </section>

          <section className="c pad" aria-label="By rule">
            <h2>By rule</h2>
            {Object.keys(m.per_rule).length === 0 ? (
              <Empty title="No flags yet">Numbers per rule appear once flags are raised.</Empty>
            ) : (
              <div className="scroll">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Rule</th>
                      <th className="r">Raised</th>
                      <th className="r">Still open</th>
                      <th className="r">Closed</th>
                      <th className="r">Dismissed</th>
                      <th className="r">Dismissal rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(m.per_rule).map(([id, r]) => (
                      <tr key={id}>
                        <td>{ruleName(id)}</td>
                        <td className="r">{num(r.raised)}</td>
                        <td className="r">{num(r.open)}</td>
                        <td className="r">{num(r.closed)}</td>
                        <td className="r">{num(r.dismissed)}</td>
                        <td className="r">{pct(r.dismissal_rate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {Object.keys(m.per_rule).length > 0 && (
              <BarList rows={Object.entries(m.per_rule).map(([id, r]) => ({ label: ruleName(id), value: r.raised }))} />
            )}
          </section>

          <section className="c pad" aria-label="Accuracy">
            <div className="row between">
              <h2 className="flush">Accuracy against the planted anomalies</h2>
              <Chip tone={synthetic ? "amber" : "grey"}>
                {synthetic ? "Synthetic data only" : "Check the data source"}
              </Chip>
            </div>
            <p className="note info small">
              This compares the flags with anomalies that were deliberately planted in the synthetic day. It says
              nothing about how accurate the rules are on real data.
            </p>
            <div className="tiles">
              <div className="c tile">
                <span className="v">{pct(m.accuracy.recall_pct)}</span>
                <span className="d muted">
                  of planted anomalies were caught ({m.accuracy.caught} of {m.accuracy.planted})
                </span>
              </div>
              <div className="c tile">
                <span className="v">{pct(m.accuracy.precision_pct)}</span>
                <span className="d muted">
                  of flags matched a planted anomaly ({num(m.accuracy.flags_not_matching_a_planted_anomaly)} did not)
                </span>
              </div>
              <div className="c tile">
                <span className="v">{num(m.accuracy.decoy_false_alarms_raised)}</span>
                <span className="d muted">false alarms on {num(m.accuracy.decoys)} look-alike cases</span>
              </div>
              <div className="c tile">
                <span className="v">{num(m.coverage_gaps.flagged_during_shift)}</span>
                <span className="d muted">
                  coverage gaps flagged in time ({num(m.coverage_gaps.flagged_after_shift)} only after the shift)
                </span>
              </div>
            </div>
            {m.accuracy.detail.length > 0 && (
              <Disclosure summary={`Each planted anomaly (${m.accuracy.detail.length})`}>
                <div className="scroll">
                  <table className="t">
                    <thead>
                      <tr>
                        <th>Rule</th>
                        <th>Worker</th>
                        <th>What was planted</th>
                        <th>Caught</th>
                        <th className="r">Minutes to flag</th>
                      </tr>
                    </thead>
                    <tbody>
                      {m.accuracy.detail.map((d, i) => (
                        <tr key={i}>
                          <td>{ruleName(d.rule)}</td>
                          <td>{d.worker}</td>
                          <td>{d.label}</td>
                          <td>
                            {d.flag_id ? (
                              <a href={`#/flags/${d.flag_id}`}>Yes, #{d.flag_id}</a>
                            ) : (
                              <Chip tone="red">Missed</Chip>
                            )}
                          </td>
                          <td className="r">
                            {typeof d.event_to_flag_min !== "number" ? "-" : num(d.event_to_flag_min, 1)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Disclosure>
            )}
          </section>
          <Disclosure summary="How the timings are measured">
            <p className="small">{m.notes}</p>
          </Disclosure>
        </div>
      )}
    </>
  );
}
