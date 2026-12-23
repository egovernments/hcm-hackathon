import PropTypes from "prop-types";
import { Accordion } from "../ui";

/** How the figures were worked out: in plain words, and the query that produced them. */
const LogicPanel = ({ logic, sql, params }) => (
  // A title that is not a string gets the accordion a unique id, so several reports can sit on one page.
  <Accordion title={<span>How this was calculated</span>}>
    <ul>
      {logic.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
    {sql && <pre>{sql}</pre>}
    {params && <pre>Parameters: {JSON.stringify(params)}</pre>}
  </Accordion>
);

LogicPanel.propTypes = {
  logic: PropTypes.arrayOf(PropTypes.string).isRequired,
  sql: PropTypes.string,
  params: PropTypes.object,
};

export default LogicPanel;
