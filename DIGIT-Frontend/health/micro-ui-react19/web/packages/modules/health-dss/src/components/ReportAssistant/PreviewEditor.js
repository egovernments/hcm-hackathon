import React, { useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, CheckBox, TextInput } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import { sampleRows } from "../../services/reportAssistant/mockData";

/** A preview with made-up rows: rename, show or hide columns, reorder them, or save as a template. */
const PreviewEditor = ({ report, title, columns, rows, onTitle, onColumns, onSaveTemplate, canSaveForTeam }) => {
  const { t } = useTranslation();
  const [visibility, setVisibility] = useState("USER");
  const [saving, setSaving] = useState(false);
  const [savedAs, setSavedAs] = useState("");
  // Saved holds until something changes; the changed report can then be saved as well.
  const current = JSON.stringify([visibility, title, columns]);
  const saved = savedAs === current;
  const save = async () => {
    setSaving(true);
    const done = await onSaveTemplate(visibility);
    setSaving(false);
    // Only a clear "no" is a failure: the sample assistant answers nothing.
    if (done !== false) setSavedAs(current);
  };
  const progress = saved && (visibility === "TEAM" ? RA.SAVED_TEAM_TEMPLATE : RA.SAVED_TEMPLATE);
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
      {canSaveForTeam && (
        <fieldset className="ra-row">
          <legend>{t(RA.SAVE_FOR)}</legend>
          {[
            ["USER", RA.SAVE_PERSONAL],
            ["TEAM", RA.SAVE_TEAM],
          ].map(([value, label]) => (
            <label key={value} className="ra-choice">
              <input type="radio" name="template-visibility" checked={visibility === value} onChange={() => setVisibility(value)} />
              {t(label)}
            </label>
          ))}
        </fieldset>
      )}
      <div className="ra-row">
        <Button
          variation="link"
          label={t(RA.SAVE_TEMPLATE)}
          isDisabled={saving || saved || !title.trim() || columns.length === 0}
          onClick={save}
        />
        <p role="status">{saving ? t(RA.SAVING) : progress && t(progress)}</p>
      </div>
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
  /** Called with "USER" or "TEAM"; answers false when it did not work. */
  onSaveTemplate: PropTypes.func.isRequired,
  canSaveForTeam: PropTypes.bool,
};

export default PreviewEditor;
