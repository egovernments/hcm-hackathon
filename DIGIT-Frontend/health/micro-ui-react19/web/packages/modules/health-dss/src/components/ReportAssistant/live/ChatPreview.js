import React, { useCallback, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, CheckBox } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { loadAreas, withNames } from "../../../services/reportAssistant/areas";
import { keptRows, previewFacts } from "../../../services/reportAssistant/chat";
import { previewRows } from "../../../services/reportAssistant/liveData";
import { labelOf } from "../../../services/reportAssistant/reportSpec";

const SAMPLE_SIZE = 5;

/** Ways to make a large report smaller. Each one is asked of the assistant, as if typed. */
const Narrow = ({ preview, columns, nameOf, areas, context, disabled, onSend }) => {
  const { t } = useTranslation();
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

/** What the report will hold, before it is created: area, dates, size, columns and a few made-up rows. */
const ChatPreview = ({ client, preview, context, locale, disabled, onSend }) => {
  const { t } = useTranslation();
  const loaded = useLoad(
    useCallback(() => loadAreas(client, { tenantId: context.tenantId, contextId: context.contextId, locale }), [
      client,
      context.tenantId,
      context.contextId,
      locale,
    ])
  );
  const areas = withNames(loaded.data || [], t);
  const facts = previewFacts(preview, areas, t);
  const nameOf = (column) => (column.code === "boundary" ? t(RA.A_AREA) : labelOf(t, column.labelCode));
  const rows = keptRows(preview, previewRows(preview)).slice(0, SAMPLE_SIZE);
  const number = new Intl.NumberFormat(locale.replace("_", "-"));

  return (
    <div className="ra-stack ra-chat-preview">
      <dl>
        {facts.areas && (
          <div>
            <dt>{t(RA.A_AREA)}</dt>
            <dd>{facts.areas.join(", ") || t(RA.ALL_AREAS)}</dd>
          </div>
        )}
        {facts.dates && (
          <div>
            <dt>{t(RA.A_PERIOD)}</dt>
            <dd>{facts.dates}</dd>
          </div>
        )}
        {facts.kept && (
          <div>
            <dt>{t(RA.ONLY_ROWS)}</dt>
            <dd>{`${nameOf(facts.kept.column)} ${facts.kept.sign} ${facts.kept.value}`}</dd>
          </div>
        )}
        <div>
          <dt>{t(RA.ABOUT_ROWS)}</dt>
          <dd>{number.format(preview.estimate.rows)}</dd>
        </div>
        <div>
          <dt>{t(RA.FILE_TYPE)}</dt>
          <dd>{preview.filePlan.format}</dd>
        </div>
      </dl>
      <div className="ra-scroll">
        <table className="ra-table">
          <thead>
            <tr>
              {facts.columns.map((column) => (
                <th key={column.code}>{nameOf(column)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              // Sample rows have no identity and never change order.
              <tr key={index}>
                {facts.columns.map(({ code }) => (
                  <td key={code}>{row[code]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ra-note">{t(RA.SAMPLE_ROWS_NOTE)}</p>
      {preview.query && (
        <details className="ra-how">
          <summary>{t(RA.QUERY)}</summary>
          <pre className="ra-query">{preview.query}</pre>
        </details>
      )}
      {preview.advisory && (
        <Narrow preview={preview} columns={facts.columns} nameOf={nameOf} areas={areas} context={context} disabled={disabled} onSend={onSend} />
      )}
    </div>
  );
};

const shared = {
  preview: PropTypes.object.isRequired,
  context: PropTypes.object.isRequired,
  disabled: PropTypes.bool.isRequired,
  onSend: PropTypes.func.isRequired,
};

Narrow.propTypes = { ...shared, columns: PropTypes.array.isRequired, nameOf: PropTypes.func.isRequired, areas: PropTypes.array.isRequired };
ChatPreview.propTypes = { ...shared, client: PropTypes.object.isRequired, locale: PropTypes.string.isRequired };

export default ChatPreview;
