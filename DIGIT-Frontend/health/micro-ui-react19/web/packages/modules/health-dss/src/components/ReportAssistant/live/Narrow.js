import React, { useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, CheckBox } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import { labelOf } from "../../../services/reportAssistant/reportSpec";

/** Ways to make a large report smaller. Each one is asked of the assistant, as if typed. */
const Narrow = ({ preview, columns, areas, context, disabled, onSend }) => {
  const { t } = useTranslation();
  const nameOf = (column) => (column.code === "boundary" ? t(RA.A_AREA) : labelOf(t, column.labelCode, column.label));
  const [panel, setPanel] = useState("");
  const [dates, setDates] = useState({ from: "", to: "" });
  const [dropped, setDropped] = useState([]);
  const canSplit = preview.advisory.suggestions?.some(({ kind }) => kind === "SPLIT_BY_BOUNDARY");
  const kept = columns.filter(({ code }) => !dropped.includes(code));
  const toggle = (name) => setPanel(panel === name ? "" : name);
  const option = (name, label) => <Button variation="secondary" size="medium" label={t(label)} isDisabled={disabled} onClick={() => toggle(name)} />;
  const ask = (text, shown = text) => onSend({ text }, shown);

  return (
    <div className="ra-stack">
      <div className="ra-row">
        {areas.length > 0 && option("area", RA.CHAT_PICK_AREA)}
        {option("dates", RA.CHAT_PICK_DATES)}
        {columns.length > 1 && option("columns", RA.CHAT_PICK_COLUMNS)}
        {canSplit && (
          <Button variation="secondary" size="medium" label={t(RA.CHAT_SPLIT)} isDisabled={disabled} onClick={() => ask(t(RA.CHAT_SPLIT))} />
        )}
      </div>
      {panel === "area" && (
        <label className="ra-field">
          {t(RA.A_AREA)}
          <select defaultValue="" disabled={disabled} onChange={(e) => ask(`${t(RA.CHAT_ONLY)} ${e.target.value}`)}>
            <option value="" disabled />
            {areas.map((area) => (
              <option key={area.code} value={area.label}>
                {area.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {panel === "dates" && (
        <div className="ra-row">
          {["from", "to"].map((end) => (
            <label key={end} className="ra-field">
              {t(end === "from" ? RA.FROM : RA.TO)}
              <input
                type="date"
                min={context.campaignStartDate}
                max={context.campaignEndDate}
                value={dates[end]}
                onChange={(e) => setDates({ ...dates, [end]: e.target.value })}
              />
            </label>
          ))}
          <Button
            variation="secondary"
            size="medium"
            label={t(RA.USE_DATES)}
            isDisabled={disabled || !dates.from || !dates.to || dates.from > dates.to}
            onClick={() => ask(`${t(RA.CHAT_ONLY_DATES)} ${dates.from} → ${dates.to}`)}
          />
        </div>
      )}
      {panel === "columns" && (
        <div className="ra-stack">
          {columns.map((column) => (
            <CheckBox
              key={column.code}
              label={nameOf(column)}
              checked={!dropped.includes(column.code)}
              onChange={() => setDropped(dropped.includes(column.code) ? dropped.filter((code) => code !== column.code) : [...dropped, column.code])}
            />
          ))}
          <Button
            variation="secondary"
            size="medium"
            label={t(RA.CHAT_USE_COLUMNS)}
            isDisabled={disabled || !dropped.length || !kept.length}
            onClick={() =>
              // The assistant is told the column codes; the thread shows their names.
              ask(
                `${t(RA.CHAT_ONLY_COLUMNS)} ${kept.map(({ code }) => code).join(", ")}`,
                `${t(RA.CHAT_ONLY_COLUMNS)} ${kept.map(nameOf).join(", ")}`
              )
            }
          />
        </div>
      )}
    </div>
  );
};

Narrow.propTypes = {
  preview: PropTypes.object.isRequired,
  columns: PropTypes.array.isRequired,
  areas: PropTypes.array.isRequired,
  context: PropTypes.object.isRequired,
  disabled: PropTypes.bool.isRequired,
  onSend: PropTypes.func.isRequired,
};

export default Narrow;
