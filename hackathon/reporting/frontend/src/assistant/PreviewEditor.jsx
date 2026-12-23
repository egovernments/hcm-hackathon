import PropTypes from "prop-types";
import { useState } from "react";
import { Button, CheckBox, TextInput } from "../ui";
import { sampleRows } from "./mockApi";

/** A preview with made-up rows: rename, show or hide columns, reorder them, or save as a template. */
const PreviewEditor = ({ report, title, columns, onTitle, onColumns, onSaveTemplate }) => {
  const [saved, setSaved] = useState(false);
  const labelOf = (key) => report.columns.find((item) => item.key === key).label;
  const toggle = (key) => onColumns(columns.includes(key) ? columns.filter((item) => item !== key) : [...columns, key]);
  const moveLeft = (index) => {
    const next = [...columns];
    [next[index - 1], next[index]] = [next[index], next[index - 1]];
    onColumns(next);
  };

  return (
    <div className="ra-preview">
      <label className="ra-field" htmlFor="report-title">
        Report title
      </label>
      <TextInput id="report-title" name="report-title" value={title} onChange={(event) => onTitle(event.target.value)} />
      <fieldset className="ra-row">
        <legend>Columns</legend>
        {report.columns.map(({ key, label }) => (
          <CheckBox key={key} label={label} checked={columns.includes(key)} onChange={() => toggle(key)} />
        ))}
      </fieldset>
      <div className="ra-scroll">
        <table className="ra-table">
          <thead>
            <tr>
              {columns.map((key, index) => (
                <th key={key} scope="col">
                  {index > 0 && (
                    <button type="button" className="ra-link" aria-label={`Move ${labelOf(key)} left`} onClick={() => moveLeft(index)}>
                      ←
                    </button>
                  )}
                  {labelOf(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sampleRows(report, 4).map((row, index) => (
              <tr key={index}>
                {columns.map((key) => (
                  <td key={key}>{row[key]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ra-note">These rows are made up to show the layout.</p>
      <Button
        variation="link"
        label={saved ? "Saved to your templates" : "Save as template"}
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
  report: PropTypes.shape({ columns: PropTypes.array, values: PropTypes.object }).isRequired,
  title: PropTypes.string.isRequired,
  columns: PropTypes.arrayOf(PropTypes.string).isRequired,
  onTitle: PropTypes.func.isRequired,
  onColumns: PropTypes.func.isRequired,
  onSaveTemplate: PropTypes.func.isRequired,
};

export default PreviewEditor;
