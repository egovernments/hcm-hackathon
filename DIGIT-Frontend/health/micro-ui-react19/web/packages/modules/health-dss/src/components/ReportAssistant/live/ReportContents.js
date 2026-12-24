import React from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../../configs/reportAssistant/keys";
import { keptRows } from "../../../services/reportAssistant/chat";
import { contentsOf } from "../../../services/reportAssistant/contents";
import { previewRows } from "../../../services/reportAssistant/liveData";
import { labelOf, templateDescription } from "../../../services/reportAssistant/reportSpec";
import SampleTable from "../SampleTable";

const ROWS = 3;

/** What the report is, what it covers and holds, and a few made-up rows, so that the user knows what will be made. */
const ReportContents = ({ template, preview, ...choices }) => {
  const { t, i18n } = useTranslation();
  const lines = preview ? contentsOf({ ...choices, template, preview }, t, i18n.language) : [];
  const columns = [...new Set((preview?.columns || []).map(({ code }) => code))];
  const nameOf = (code) => {
    const { labelCode, label } = preview.columns.find((column) => column.code === code);
    return labelOf(t, labelCode, label);
  };
  const rows = preview ? keptRows(preview, previewRows(preview)).slice(0, ROWS) : [];

  return (
    <section className="ra-contents" aria-label={t(RA.CONTENTS)}>
      <p>{templateDescription(t, template)}</p>
      <dl>
        {lines.map(([label, text]) => (
          <div key={label}>
            <dt>{t(label).replace(/:$/, "")}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      {rows.length > 0 && (
        <details>
          <summary>{t(RA.EXAMPLE_ROWS)}</summary>
          <SampleTable columns={columns} rows={rows} nameOf={nameOf} />
        </details>
      )}
    </section>
  );
};

ReportContents.propTypes = {
  template: PropTypes.object.isRequired,
  /** The service's last preview; none until the first answer. */
  preview: PropTypes.object,
  spec: PropTypes.object.isRequired,
  areas: PropTypes.array.isRequired,
  missing: PropTypes.array.isRequired,
  rows: PropTypes.number,
};

export default ReportContents;
