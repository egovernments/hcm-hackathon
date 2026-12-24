import React, { useId } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../../configs/reportAssistant/keys";
import { previewFacts } from "../../../services/reportAssistant/chat";
import { ALL, missingChoices, offersAll, ONE, onlyAll, SAME, wrongChoice } from "../../../services/reportAssistant/required";
import Select from "../Select";

/** One of a few answers, each a single tap. None is ticked until the user picks one. */
const Options = ({ legend, options, value, onChange, children }) => {
  const name = useId();
  return (
    <fieldset className="ra-row">
      <legend>{legend}</legend>
      {options.map((option) => (
        <label key={option.value} className="ra-choice">
          <input type="radio" name={name} checked={value === option.value} onChange={() => onChange(option.value)} />
          {option.label}
        </label>
      ))}
      {children}
    </fieldset>
  );
};

/**
 * What the user chooses about a report: its area, period and cycle, as far as its template has them. A new choice
 * goes beside these. `only` names the ones to show when the others are asked elsewhere.
 */
const ReportChoices = ({ template, context, spec, areas, value, only = ["area", "period", "cycle"], onChange }) => {
  const { t } = useTranslation();
  const shows = (id, filter) => only.includes(id) && template.filters.includes(filter);
  const set = (change) => onChange({ ...value, ...change });
  const open = missingChoices(template, value).map(({ id }) => id);
  const named = (id, label) => (open.includes(id) ? `${t(label)} · ${t(RA.REQUIRED)}` : t(label));
  const wrong = wrongChoice(value);
  const codes = spec.boundaryCodes || [];
  const names = previewFacts({ columns: [], spec }, areas, t).areas;
  const cycles = spec.filters?.cycle?.values || [];
  const everyCycle = { value: ALL, label: t(RA.ALL_CYCLES) };

  return (
    <div className="ra-stack">
      {shows("area", "boundary") && (
        <div className="ra-row">
          <Select
            label={named("area", RA.A_AREA)}
            placeholder={t(RA.CHAT_PICK_AREA)}
            options={[
              ...(codes.length ? [{ value: SAME, label: names ? names.join(", ") : t(RA.RERUN_SAME_AREAS) }] : []),
              ...(offersAll(template, "boundary") ? [{ value: ALL, label: t(RA.ALL_AREAS) }] : []),
              ...areas.filter(({ code }) => codes.join() !== code).map(({ code, label }) => ({ value: code, label })),
            ]}
            value={value.area}
            onChange={(area) => set({ area })}
          />
        </div>
      )}
      {shows("period", "date_range") && (
        <Options
          legend={named("period", RA.A_PERIOD)}
          options={[RA.OPT_CAMPAIGN, RA.OPT_CUSTOM].map((key) => ({ value: key, label: t(key) }))}
          value={value.period}
          onChange={(period) => set({ period })}
        >
          {value.period === RA.OPT_CUSTOM &&
            ["from", "to"].map((end) => (
              <label key={end} className="ra-field">
                {t(end === "from" ? RA.FROM : RA.TO)}
                <input
                  type="date"
                  required
                  min={context.campaignStartDate}
                  max={context.campaignEndDate}
                  value={value[end]}
                  onChange={(event) => set({ [end]: event.target.value })}
                />
              </label>
            ))}
        </Options>
      )}
      {shows("cycle", "cycle") && (
        <Options
          legend={named("cycle", RA.CYCLE)}
          options={
            onlyAll(template, "cycle")
              ? [everyCycle]
              : [...(cycles.length > 1 ? [{ value: SAME, label: cycles.join(", ") }] : []), everyCycle, { value: ONE, label: t(RA.ONE_CYCLE) }]
          }
          value={value.cycles}
          onChange={(picked) => set({ cycles: picked })}
        >
          {value.cycles === ONE && (
            <input
              type="number"
              min="1"
              step="1"
              required
              className="ra-number"
              aria-label={t(RA.CYCLE)}
              aria-invalid={wrong === RA.BAD_CYCLE}
              value={value.cycle}
              // Not onChange: text that is no number leaves the value empty, which React takes for no change.
              onInput={({ target }) => set({ cycle: target.value })}
            />
          )}
        </Options>
      )}
      {wrong && <p role="alert">{t(wrong)}</p>}
    </div>
  );
};

Options.propTypes = {
  legend: PropTypes.string.isRequired,
  options: PropTypes.arrayOf(PropTypes.shape({ value: PropTypes.string, label: PropTypes.string })).isRequired,
  value: PropTypes.string,
  onChange: PropTypes.func.isRequired,
  children: PropTypes.node,
};

ReportChoices.propTypes = {
  template: PropTypes.object.isRequired,
  context: PropTypes.object.isRequired,
  /** The report as it was before any choice here. */
  spec: PropTypes.object.isRequired,
  areas: PropTypes.array.isRequired,
  value: PropTypes.object.isRequired,
  only: PropTypes.arrayOf(PropTypes.string),
  onChange: PropTypes.func.isRequired,
};

export default ReportChoices;
