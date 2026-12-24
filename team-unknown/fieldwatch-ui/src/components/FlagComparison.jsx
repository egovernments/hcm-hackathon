// The flag's numbers side by side with what they are compared with: a bar that says how much is wrong,
// then a table for each kind of comparison. Colour always comes with a sign and words.

import { compareFlag } from "../utils/compare.js";
import { formatNumber } from "../utils/format.js";

const SIGN = { ok: "✓", warn: "≈", bad: "✕" };

export function FlagComparison({ flag }) {
  const { summary, groups } = compareFlag(flag);
  if (!groups.length) return null;
  const parts = summary ? summary.parts.filter((p) => p.value > 0) : [];
  return (
    <div className="fw-cmp">
      {summary && (
        <div className="fw-cmp-sum">
          <p><b>{summary.strong}</b> {summary.rest}</p>
          <div className="bar" aria-hidden="true">
            {parts.map((p) => <span key={p.label} className={p.tone} style={{ flexGrow: p.value }} />)}
          </div>
          <ul>
            {parts.map((p) => <li key={p.label}><i className={p.tone} aria-hidden="true" />{p.text ?? formatNumber(p.value)} {p.label}</li>)}
          </ul>
        </div>
      )}
      {groups.map((g) => (
        <section key={g.title} aria-label={g.title}>
          <header>
            <h3>{g.title}</h3>
            <span>{g.rows.filter((r) => r.tone === "ok").length} of {g.rows.length} as expected</span>
          </header>
          <table>
            <thead>
              <tr><th scope="col">Detail</th><th scope="col">{flag.workerRef ? "This worker" : "This area"}</th><th scope="col">Compared with</th><th scope="col">Result</th></tr>
            </thead>
            <tbody>
              {g.rows.map((r) => (
                <tr key={r.key} className={r.tone}>
                  <th scope="row">{r.label}</th>
                  <td className="fw-num">{r.mine}{r.note && <small>{r.note}</small>}</td>
                  <td className="fw-num">{r.other}</td>
                  <td><span className="result"><i aria-hidden="true">{SIGN[r.tone]}</i>{r.result}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          {g.foot && <p className="fw-small fw-muted">{g.foot}</p>}
        </section>
      ))}
    </div>
  );
}
