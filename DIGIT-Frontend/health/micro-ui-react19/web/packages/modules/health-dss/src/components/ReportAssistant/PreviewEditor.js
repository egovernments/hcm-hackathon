import React, { useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, CheckBox, TextInput } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import { sampleRows } from "../../services/reportAssistant/mockData";

/** A preview with made-up rows: rename, show or hide columns, reorder them, or save as a template. */
const PreviewEditor = ({ report, title, columns, rows, onTitle, onColumns, onSaveTemplate }) => {
  const { t } = useTranslation();
  const [saved, setSaved] = useState(false);
  const labelOf = (key) => t(report.columns.find((column) => column.key === key).label);
  const toggle = (key) => onColumns(columns.includes(key) ? columns.filter((item) => item !== key) : [...columns, key]);
  const moveLeft = (index) => {
    const next = [...columns];
    [next[index - 1], next[index]] = [next[index], next[index - 1]];
    onColumns(next);
  };

  return (
    <div className="ra-preview">
      <label className="ra-field" htmlFor="report-title">
        {t(RA.REPORT_TITLE)}
      </label>
      <TextInput id="report-title" name="report-title" value={title} onChange={(event) => onTitle(event.target.value)} />
      <fieldset className="ra-row">
        <legend>{t(RA.COLUMNS)}</legend>
        {report.columns.map(({ key }) => (
          <CheckBox key={key} label={labelOf(key)} checked={columns.includes(key)} onChange={() => toggle(key)} />
        ))}
      </fieldset>
      <div className="ra-scroll">
        <table className="ra-table">
          <thead>
            <tr>
              {columns.map((key, index) => (
                <th key={key} scope="col">
                  {index > 0 && (
                    <button type="button" className="ra-move" aria-label={`${t(RA.MOVE_LEFT)}: ${labelOf(key)}`} onClick={() => moveLeft(index)}>
                      ←
                    </button>
                  )}
                  {labelOf(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(rows || sampleRows(report, 4)).map((row, index) => (
              // The sample rows never change order, so their position identifies them.
              <tr key={index}>
                {columns.map((key) => (
                  <td key={key}>{row[key]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ra-note">{t(RA.SAMPLE_ROWS_NOTE)}</p>
      <Button
        variation="link"
        label={t(saved ? RA.SAVED_TEMPLATE : RA.SAVE_TEMPLATE)}
        isDisabled={saved || !title.trim() || columns.length === 0}
        onClick={() => {
          onSaveTemplate();
          setSaved(true);
        }}
      />
    </div>
  );
};

PreviewEditor.propTypes = {
  report: PropTypes.shape({ columns: PropTypes.array }).isRequired,
  title: PropTypes.string.isRequired,
  columns: PropTypes.arrayOf(PropTypes.string).isRequired,
  rows: PropTypes.arrayOf(PropTypes.object),
  onTitle: PropTypes.func.isRequired,
  onColumns: PropTypes.func.isRequired,
  onSaveTemplate: PropTypes.func.isRequired,
};

export default PreviewEditor;
