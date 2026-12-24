import type { Answers, AskedVillage, Layout, Values } from "../../api/collectTypes";
import { asksSites, farFromLast, NAME } from "../../lib/answers";
import { heading, valueInWords } from "../../lib/answerWords";
import { formatNumber } from "../../labels";

interface Props {
  layout: Layout;
  villages: AskedVillage[];
  answers: Answers;
  warningPercent: number;
  /** For the planner: the people of the last campaign beside the new number. */
  withLast?: boolean;
}

/** An answer to read. */
export function AnswerTable({ layout, villages, answers, warningPercent, withLast = false }: Props) {
  const questions = answers.new_villages.length ? layout.new_villages : layout.villages;
  const cells = (values: Values) =>
    questions.map((q) => (
      <td key={q.key} data-label={heading(q)} className={q.kind === "number" ? "r" : ""}>
        {valueInWords(q, values[q.key])}
      </td>
    ));
  return (
    <>
      {asksSites(layout) && (
        <>
          <h3>Sites</h3>
          <table className="t form-table spaced">
            <thead>
              <tr>
                <th>Name of the site</th>
                {layout.sites.map((q) => (
                  <th key={q.key}>{heading(q)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {answers.sites.map((site, index) => (
                <tr key={index}>
                  <th scope="row">{String(site[NAME] ?? "")}</th>
                  {layout.sites.map((q) => (
                    <td key={q.key} data-label={heading(q)}>
                      {valueInWords(q, site[q.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <h3>Villages</h3>
      <table className="t form-table">
        <thead>
          <tr>
            <th>Village</th>
            {withLast && <th className="r">People in the last campaign</th>}
            {questions.map((q) => (
              <th key={q.key} className={q.kind === "number" ? "r" : ""}>
                {heading(q)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {villages.map((v) => {
            const values = answers.villages[v.code] ?? {};
            const far = farFromLast(values, v, warningPercent);
            return (
              <tr key={v.code} className={far ? "look" : ""}>
                <th scope="row">
                  {v.name}
                  {far && (
                    <span className="far">
                      {far.percent}% {far.more ? "more" : "fewer"} than the last campaign
                    </span>
                  )}
                </th>
                {withLast && (
                  <td className="r" data-label="People in the last campaign">
                    {formatNumber(v.last_people)}
                  </td>
                )}
                {answers.empty.includes(v.code) ? (
                  <td colSpan={questions.length} className="muted">
                    Nobody lives there
                  </td>
                ) : (
                  cells(values)
                )}
              </tr>
            );
          })}
          {answers.new_villages.map((values, index) => (
            <tr key={`new-${index}`} className="look">
              <th scope="row">
                {String(values[NAME] ?? "")} <span className="far">New: not in HCM</span>
              </th>
              {withLast && <td className="r">—</td>}
              {cells(values)}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
