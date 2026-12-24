import React, { useCallback, useMemo, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { CheckBox } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { loadAreas, withNames } from "../../../services/reportAssistant/areas";
import { isOver } from "../../../services/reportAssistant/liveData";
import { rerunSpec, rowLimitOf } from "../../../services/reportAssistant/reportSpec";
import DeliveryPanel from "../DeliveryPanel";
import Select from "../Select";
import ErrorNote from "./ErrorNote";
import PreviewPopup from "./PreviewPopup";

const SAME = "";
const ALL = "*";

/** The choices of the last run, to change before it runs again. */
const Choices = ({ client, context, run, template, areas, onCreate, onSchedule }) => {
  const { t } = useTranslation();
  const last = run.spec.filters?.date_range;
  const [area, setArea] = useState(SAME);
  const [dates, setDates] = useState({ from: last?.from || "", to: last?.to || "" });
  const [accepted, setAccepted] = useState(null);
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const formats = template.formats.filter((item) => context.formats.includes(item));
  const { from, to } = dates;
  const badDates = Boolean(from && to && from > to);
  const narrowed = Boolean(run.spec.boundaryCodes?.length);

  const specFor = useCallback(
    (format) => rerunSpec(run.spec, { format, areaCode: area === ALL ? null : area || undefined, from, to }),
    [run, area, from, to]
  );
  const [first] = formats;
  const preview = useLoad(useMemo(() => (badDates ? null : () => client.preview(specFor(first))), [client, specFor, badDates, first]));
  const shown = preview.data?.preview;
  const advisory = shown?.advisory;
  // Agreeing to a large report counts only for the figures it was given for.
  const agreed = Boolean(shown) && accepted === shown;
  const blocked = !shown || (Boolean(advisory) && (!advisory.continueAllowed || !agreed));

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
        <Select
          label={t(RA.A_AREA)}
          options={[
            { value: SAME, label: t(narrowed ? RA.RERUN_SAME_AREAS : RA.ALL_AREAS) },
            ...(narrowed ? [{ value: ALL, label: t(RA.ALL_AREAS) }] : []),
            ...areas.map(({ code, label }) => ({ value: code, label })),
          ]}
          value={area}
          onChange={setArea}
        />
        {template.filters.includes("date_range") &&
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
      {template.filters.includes("date_range") && (
        <p id="rerun-dates" className="ra-note">
          {t(RA.RERUN_ALL_DATES)}
        </p>
      )}
      {badDates && <p role="alert">{t(RA.BAD_END)}</p>}
      {preview.loading && <p role="status">{t(RA.LOADING)}</p>}
      <ErrorNote error={preview.error} onRetry={preview.reload} />
      {advisory && (
        <div className="ra-notice" role="status">
          <p>{t(RA.LARGE_WARNING)}</p>
          {advisory.continueAllowed && <CheckBox label={t(RA.LARGE_CONTINUE)} checked={agreed} onChange={() => setAccepted(agreed ? null : shown)} />}
        </div>
      )}
      <ErrorNote error={failure} />
      <DeliveryPanel
        disabled={busy || blocked}
        rows={shown?.estimate?.rows}
        formats={formats.map((item) => item.toLowerCase())}
        downloadLabel={RA.RUN_NOW}
        pdfLimit={rowLimitOf(context, "PDF")}
        canSchedule={context.features.includes("SCHEDULE")}
        ended={isOver(context.campaignEndDate)}
        latestEnd={failure?.params?.latestEndDate}
        onDownload={(format) => act(() => onCreate(specFor(format.toUpperCase()), agreed))}
        onSchedule={(when, format, form) => act(() => onSchedule(specFor(format.toUpperCase()), form))}
      />
    </>
  );
};

/** Run again: the last run's area and dates are shown to check or change, and a file type is asked for, before anything runs. */
const RerunForm = ({ name, onClose, locale, ...props }) => {
  const { client, context, run } = props;
  const { t } = useTranslation();
  const code = run.spec.templateCode;
  const loaded = useLoad(
    useCallback(async () => {
      const criteria = { tenantId: context.tenantId, contextId: context.contextId, locale };
      const [{ template }, areas] = await Promise.all([client.template(context.tenantId, code), loadAreas(client, criteria)]);
      return { template, areas };
    }, [client, context, code, locale])
  );

  return (
    <PreviewPopup title={`${t(RA.ACTION_RUN_AGAIN)}: ${name}`} subtitle={context.campaignName} onClose={onClose}>
      <section className="ra-result ra-rerun ra-stack">
        {loaded.loading && <p role="status">{t(RA.LOADING)}</p>}
        <ErrorNote error={loaded.error} onRetry={loaded.reload} />
        {loaded.data && <Choices {...props} template={loaded.data.template} areas={withNames(loaded.data.areas, t)} />}
      </section>
    </PreviewPopup>
  );
};

const shared = {
  client: PropTypes.object.isRequired,
  context: PropTypes.object.isRequired,
  run: PropTypes.shape({ spec: PropTypes.object }).isRequired,
  onCreate: PropTypes.func.isRequired,
  onSchedule: PropTypes.func.isRequired,
};

Choices.propTypes = { ...shared, template: PropTypes.object.isRequired, areas: PropTypes.array.isRequired };
RerunForm.propTypes = { ...shared, name: PropTypes.string.isRequired, locale: PropTypes.string.isRequired, onClose: PropTypes.func.isRequired };

export default RerunForm;
