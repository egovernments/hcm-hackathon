import React from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../configs/reportAssistant/keys";
import { formatNumber } from "./format";

/** The logic behind the report in plain words. */
const HowCalculated = ({ report, answerText, columnNames, rows, note = RA.PROTOTYPE_NOTE, query }) => {
  const { t, i18n } = useTranslation();
  return (
    <details className="ra-how">
      <summary>{t(RA.HOW_CALCULATED)}</summary>
      <ul>
        <li>
          <strong>{t(RA.WHAT_COUNTED)}:</strong> {t(report.description)}
        </li>
        {report.prompts.map((prompt) => (
          <li key={prompt.id}>
            <strong>{t(prompt.label)}:</strong> {answerText(prompt.id)}
          </li>
        ))}
        <li>
          <strong>{t(RA.COLUMNS)}:</strong> {columnNames.join(", ")}
        </li>
        <li>
          <strong>{t(RA.SIZE)}:</strong> {t(RA.ABOUT_ROWS)} {formatNumber(rows, i18n.language)}
        </li>
      </ul>
      {query && (
        <>
          <p>
            <strong>{t(RA.QUERY)}</strong>
          </p>
          <pre className="ra-query">{query}</pre>
          <p className="ra-note">{t(RA.QUERY_PLACEHOLDERS)}</p>
        </>
      )}
      <p className="ra-note">{t(note)}</p>
    </details>
  );
};

HowCalculated.propTypes = {
  report: PropTypes.shape({ description: PropTypes.string, prompts: PropTypes.array }).isRequired,
  answerText: PropTypes.func.isRequired,
  columnNames: PropTypes.arrayOf(PropTypes.string).isRequired,
  rows: PropTypes.number.isRequired,
  note: PropTypes.string,
  query: PropTypes.string,
};

export default HowCalculated;
