import PropTypes from "prop-types";
import { ANSWER_LABELS } from "./mockConversation";

/** The logic behind the report in plain words. */
const HowCalculated = ({ report, answers, columns, rows }) => (
  <details className="ra-how">
    <summary>How this was calculated</summary>
    <ul>
      <li>
        <strong>What is counted:</strong> {report.description}
      </li>
      {report.prompts.map((prompt) => (
        <li key={prompt.id}>
          <strong>{ANSWER_LABELS[prompt.id]}:</strong> {(prompt.id === "period" && answers.range) || answers[prompt.id]}
        </li>
      ))}
      <li>
        <strong>Columns:</strong> {columns.map((key) => report.columns.find((column) => column.key === key).label).join(", ")}
      </li>
      <li>
        <strong>Size:</strong> about {rows.toLocaleString("en-IN")} rows
      </li>
    </ul>
    <p className="ra-note">Made-up explanation. The real one will come from the server with the report.</p>
  </details>
);

HowCalculated.propTypes = {
  report: PropTypes.shape({ description: PropTypes.string, prompts: PropTypes.array, columns: PropTypes.array }).isRequired,
  answers: PropTypes.object.isRequired,
  columns: PropTypes.arrayOf(PropTypes.string).isRequired,
  rows: PropTypes.number.isRequired,
};

export default HowCalculated;
