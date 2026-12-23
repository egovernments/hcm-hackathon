import React, { useCallback, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, CheckBox } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { applyPatch, buildSpec, labelOf, templateName } from "../../../services/reportAssistant/reportSpec";
import Select from "../Select";
import ErrorNote from "./ErrorNote";

const newKey = () => `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** The first rows of the report as the service shows them: made-up values in the real columns. */
const Preview = ({ preview }) => {
  const { t } = useTranslation();
  return (
    <div className="ra-scroll">
      <p className="ra-badge">{t(RA.SAMPLE_ROWS)}</p>
      <table className="ra-table">
        <thead>
          <tr>
            {preview.columns.map((column, index) => (
              <th key={`${column.code}-${index}`} scope="col">
                {labelOf(t, column.labelCode)}
                {column.repeatValue ? ` (${column.repeatValue})` : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {preview.sampleRows.map((row, index) => (
            <tr key={index}>
              {row.map((value, cell) => (
                <td key={cell}>{String(value ?? "")}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

Preview.propTypes = { preview: PropTypes.shape({ columns: PropTypes.array, sampleRows: PropTypes.array }).isRequired };

/** Choose filters, columns and file type for one template, see the preview and create the report. */
const ReportBuilder = ({ client, context, code, areaCode, locale, onCreated, onBack }) => {
  const { t } = useTranslation();
  const [format, setFormat] = useState("");
  const [cycle, setCycle] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [hidden, setHidden] = useState({});
  const [patch, setPatch] = useState(null);
  const [preview, setPreview] = useState(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // One key per request the user asks for, kept so that a retry cannot create a second report.
  const [key, setKey] = useState(newKey);

  const loaded = useLoad(useCallback(() => client.template(context.tenantId, code), [client, context.tenantId, code]));
  const template = loaded.data?.template;

  if (loaded.error) return <ErrorNote error={loaded.error} onRetry={loaded.reload} />;
  if (!template) return <p role="status">{t(RA.LOADING)}</p>;

  const formats = template.formats.filter((item) => context.formats.includes(item));
  const chosen = format || formats[0];
  const specOf = (extra) => {
    const spec = buildSpec({
      tenantId: context.tenantId,
      contextId: context.contextId,
      template,
      format: chosen,
      locale,
      areaCode,
      cycle,
      from,
      to,
      hidden,
    });
    return extra ? applyPatch(spec, extra) : spec;
  };

  /** Anything the user changes makes the preview, and the request key, out of date. */
  const edit = (setter) => (value) => {
    setter(value);
    setPreview(null);
    setPatch(null);
    setAccepted(false);
    setError(null);
    setKey(newKey());
  };

  const run = async (action) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(failure);
    }
    setBusy(false);
  };

  const show = (extra) =>
    run(async () => {
      const answer = await client.preview(specOf(extra));
      setPatch(extra || null);
      setPreview(answer.preview);
    });

  const create = () =>
    run(async () => {
      const answer = await client.create(specOf(patch), key, accepted);
      onCreated(answer.run);
    });

  const toggle = (sheet, column) =>
    edit(setHidden)({
      ...hidden,
      [sheet]: (hidden[sheet] || []).includes(column) ? hidden[sheet].filter((item) => item !== column) : [...(hidden[sheet] || []), column],
    });

  const advisory = preview?.advisory;
  const needsConsent = Boolean(advisory?.continueAllowed) && !accepted;
  const blocked = Boolean(advisory) && !advisory.continueAllowed;

  return (
    <section className="ra-panel ra-stack" aria-label={templateName(t, template)}>
      <div className="ra-toolbar">
        <Button variation="link" size="medium" label={t(RA.BACK)} onClick={onBack} />
        <h2>{templateName(t, template)}</h2>
      </div>
      <div className="ra-row">
        <Select label={t(RA.FILE_TYPE)} options={formats.map((item) => ({ value: item, label: item }))} value={chosen} onChange={edit(setFormat)} />
        {template.filters.includes("cycle") && (
          <label className="ra-field">
            {t(RA.CYCLE)}
            <input type="number" min="1" value={cycle} onChange={(event) => edit(setCycle)(event.target.value)} />
          </label>
        )}
        {template.filters.includes("date_range") && (
          <>
            <label className="ra-field">
              {t(RA.DATE_FROM)}
              <input type="date" value={from} onChange={(event) => edit(setFrom)(event.target.value)} />
            </label>
            <label className="ra-field">
              {t(RA.DATE_TO)}
              <input type="date" value={to} onChange={(event) => edit(setTo)(event.target.value)} />
            </label>
          </>
        )}
      </div>
      {template.sheets.map((sheet) => (
        <fieldset key={sheet.key} className="ra-columns">
          <legend>
            {t(RA.COLUMNS)}: {labelOf(t, sheet.nameCode || sheet.key)}
          </legend>
          {sheet.columns.map((column) => (
            <CheckBox
              key={column}
              label={labelOf(t, `HCM_REPORT_COLUMN_${column.toUpperCase()}`)}
              checked={!(hidden[sheet.key] || []).includes(column)}
              onChange={() => toggle(sheet.key, column)}
            />
          ))}
        </fieldset>
      ))}
      {preview && <Preview preview={preview} />}
      {advisory && (
        <div className="ra-notice">
          <p>{t(RA.LARGE_WARNING)}</p>
          {(advisory.suggestions || []).map((suggestion) => (
            <Button
              key={suggestion.labelCode}
              variation="secondary"
              size="medium"
              label={labelOf(t, suggestion.labelCode)}
              onClick={() => show(suggestion.specPatch)}
            />
          ))}
          {advisory.continueAllowed && <CheckBox label={t(RA.LARGE_CONTINUE)} checked={accepted} onChange={() => setAccepted(!accepted)} />}
        </div>
      )}
      <ErrorNote error={error} />
      <div className="ra-toolbar">
        <Button variation="secondary" size="medium" label={t(RA.SHOW_PREVIEW)} isDisabled={busy} onClick={() => show()} />
        <Button variation="primary" size="medium" label={t(RA.CREATE_REPORT)} isDisabled={busy || needsConsent || blocked} onClick={create} />
        {busy && <span role="status">{t(RA.LOADING)}</span>}
      </div>
    </section>
  );
};

ReportBuilder.propTypes = {
  client: PropTypes.shape({ template: PropTypes.func, preview: PropTypes.func, create: PropTypes.func }).isRequired,
  context: PropTypes.shape({ tenantId: PropTypes.string, contextId: PropTypes.string, formats: PropTypes.arrayOf(PropTypes.string) }).isRequired,
  code: PropTypes.string.isRequired,
  areaCode: PropTypes.string,
  locale: PropTypes.string.isRequired,
  onCreated: PropTypes.func.isRequired,
  onBack: PropTypes.func.isRequired,
};

export default ReportBuilder;
