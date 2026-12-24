import React, { useCallback, useMemo, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { CheckBox } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { loadAreas, withNames } from "../../../services/reportAssistant/areas";
import { previewFacts } from "../../../services/reportAssistant/chat";
import { isOver } from "../../../services/reportAssistant/liveData";
import { rerunSpec, rowLimitOf, templateName } from "../../../services/reportAssistant/reportSpec";
import DeliveryPanel from "../DeliveryPanel";
import Select from "../Select";
import ErrorNote from "./ErrorNote";
import PreviewPopup from "./PreviewPopup";

const SAME = "";
const ALL = "*";

/** The choices of a report, to change before it runs. */
const Choices = ({ client, context, spec, template, areas, weekly, onCreate, onSchedule }) => {
  const { t } = useTranslation();
  const last = spec.filters?.date_range;
  const cycles = spec.filters?.cycle?.values || [];
  const [area, setArea] = useState(SAME);
  const [dates, setDates] = useState({ from: last?.from || "", to: last?.to || "" });
  // One box cannot show several cycles: they stay as they are until it is used.
  const [cycle, setCycle] = useState(cycles.length > 1 ? undefined : String(cycles[0] ?? ""));
  const [badCycle, setBadCycle] = useState(false);
  const [accepted, setAccepted] = useState(null);
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const formats = template.formats.filter((item) => context.formats.includes(item));
  const { from, to } = dates;
  const badDates = Boolean(from && to && from > to);
  const narrowed = Boolean(spec.boundaryCodes?.length);
  const areaNames = previewFacts({ columns: [], spec }, areas, t).areas;
  const sameAreas = areaNames ? `${t(RA.RERUN_SAME_AREAS)} (${areaNames.join(", ")})` : t(RA.RERUN_SAME_AREAS);
  const has = (filter) => template.filters.includes(filter);

  const specFor = useCallback(
    (format) => rerunSpec(spec, { format, areaCode: area === ALL ? null : area || undefined, cycle, from, to }),
    [spec, area, cycle, from, to]
  );
  const [first] = formats;
  const preview = useLoad(
    useMemo(() => (badDates || badCycle ? null : () => client.preview(specFor(first))), [client, specFor, badDates, badCycle, first])
  );
  const shown = preview.data?.preview;
  const advisory = shown?.advisory;
  const empty = shown?.estimate?.rows === 0;
  // Agreeing to a large report counts only for the figures it was given for.
  const agreed = Boolean(shown) && accepted === shown;
  const blocked = !shown || (Boolean(advisory) && (!advisory.continueAllowed || !agreed));

  const ended = isOver(context.campaignEndDate);
  const { campaignEndDate: until } = context;
  const everyWeek = weekly && { repeat: "week", ...(until && !ended && { until }) };

  const act = async (action) => {
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(error);
      setBusy(false);
    }
  };

  return (
    <>
      <p>{t(RA.RERUN_HINT)}</p>
      <div className="ra-row">
        {has("boundary") && (
          <Select
            label={t(RA.A_AREA)}
            options={[
              { value: SAME, label: narrowed ? sameAreas : t(RA.ALL_AREAS) },
              ...(narrowed ? [{ value: ALL, label: t(RA.ALL_AREAS) }] : []),
              ...areas.map(({ code, label }) => ({ value: code, label })),
            ]}
            value={area}
            onChange={setArea}
          />
        )}
        {has("cycle") && (
          <label className="ra-field">
            {t(RA.CYCLE)}
            <input
              type="number"
              min="1"
              step="1"
              value={cycle ?? ""}
              aria-invalid={badCycle}
              aria-describedby="rerun-cycle"
              // Not onChange: text that is no number leaves the value empty, which React takes for no change.
              onInput={({ target }) => {
                setCycle(target.value);
                setBadCycle(!target.validity.valid);
              }}
            />
          </label>
        )}
        {has("date_range") &&
          ["from", "to"].map((end) => (
            <label key={end} className="ra-field">
              {t(end === "from" ? RA.FROM : RA.TO)}
              <input
                type="date"
                min={context.campaignStartDate}
                max={context.campaignEndDate}
                value={dates[end]}
                aria-describedby="rerun-dates"
                onChange={(event) => setDates({ ...dates, [end]: event.target.value })}
              />
            </label>
          ))}
      </div>
      {has("cycle") && (
        <p id="rerun-cycle" className="ra-note">
          {cycle === undefined ? `${t(RA.CYCLE)}: ${cycles.join(", ")}` : t(RA.RERUN_ALL_CYCLES)}
        </p>
      )}
      {has("date_range") && (
        <p id="rerun-dates" className="ra-note">
          {t(RA.RERUN_ALL_DATES)}
        </p>
      )}
      {badDates && <p role="alert">{t(RA.BAD_END)}</p>}
      {badCycle && <p role="alert">{t(RA.BAD_CYCLE)}</p>}
      {preview.loading && <p role="status">{t(RA.LOADING)}</p>}
      <ErrorNote error={preview.error} onRetry={preview.reload} />
      {empty && <p role="status">{t(RA.NO_ROWS)}</p>}
      {advisory && (
        <div className="ra-notice" role="status">
          <p>{t(RA.LARGE_WARNING)}</p>
          {advisory.continueAllowed && <CheckBox label={t(RA.LARGE_CONTINUE)} checked={agreed} onChange={() => setAccepted(agreed ? null : shown)} />}
        </div>
      )}
      <ErrorNote error={failure} />
      <DeliveryPanel
        disabled={busy || blocked}
        empty={empty}
        rows={shown?.estimate?.rows}
        formats={formats.map((item) => item.toLowerCase())}
        downloadLabel={RA.RUN_NOW}
        pdfLimit={rowLimitOf(context, "PDF")}
        canSchedule={context.features.includes("SCHEDULE")}
        ended={ended}
        initialFormat={weekly ? spec.format?.toLowerCase() : undefined}
        initialSchedule={everyWeek || undefined}
        latestEnd={failure?.params?.latestEndDate}
        onDownload={(format) => act(() => onCreate(specFor(format.toUpperCase()), agreed))}
        onSchedule={(when, format, form) => act(() => onSchedule(specFor(format.toUpperCase()), form))}
      />
    </>
  );
};

/**
 * The area, cycle and dates of a report to check or change, with its file type and when to run it, before anything runs.
 * The report is a run's `spec`, or one the service holds under its `specRef`. Its name is its template's unless given.
 * `weekly` opens the schedule form with every week chosen.
 */
const RerunForm = ({ title, name, onClose, locale, spec, ...props }) => {
  const { client, context } = props;
  const { t } = useTranslation();
  const loaded = useLoad(
    useCallback(async () => {
      // A held report takes no changes, so its details are read once and sent in full from here on.
      const known = spec.specRef ? (await client.preview(spec)).preview.spec : spec;
      const criteria = { tenantId: context.tenantId, contextId: context.contextId, locale };
      const [{ template }, areas] = await Promise.all([client.template(context.tenantId, known.templateCode), loadAreas(client, criteria)]);
      return { spec: known, template, areas };
    }, [client, context, spec, locale])
  );
  const shownName = name || (loaded.data && templateName(t, loaded.data.template));

  return (
    <PreviewPopup title={shownName ? `${title}: ${shownName}` : title} subtitle={context.campaignName} onClose={onClose}>
      <section className="ra-result ra-rerun ra-stack">
        {loaded.loading && <p role="status">{t(RA.LOADING)}</p>}
        <ErrorNote error={loaded.error} onRetry={loaded.reload} />
        {loaded.data && <Choices {...props} spec={loaded.data.spec} template={loaded.data.template} areas={withNames(loaded.data.areas, t)} />}
      </section>
    </PreviewPopup>
  );
};

const shared = {
  client: PropTypes.object.isRequired,
  context: PropTypes.object.isRequired,
  spec: PropTypes.object.isRequired,
  weekly: PropTypes.bool,
  onCreate: PropTypes.func.isRequired,
  onSchedule: PropTypes.func.isRequired,
};

Choices.propTypes = { ...shared, template: PropTypes.object.isRequired, areas: PropTypes.array.isRequired };
RerunForm.propTypes = {
  ...shared,
  title: PropTypes.string.isRequired,
  name: PropTypes.string,
  locale: PropTypes.string.isRequired,
  onClose: PropTypes.func.isRequired,
};

export default RerunForm;
