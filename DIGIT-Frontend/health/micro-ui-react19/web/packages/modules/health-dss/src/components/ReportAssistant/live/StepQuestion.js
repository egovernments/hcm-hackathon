import React, { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import { inPast, lastWeek, rangeOption, REPEATS, sameAreas, suggestionLabel } from "../../../services/reportAssistant/ask";
import { now } from "../../../services/reportAssistant/clock";
import { isOver } from "../../../services/reportAssistant/liveData";
import { ALL, offersAll, ONE, SAME, wrongChoice } from "../../../services/reportAssistant/required";
import Choices from "../Choices";
import { FORMATS, isoDay } from "../format";

/** Boxes to fill in, sent together. With `takeFocus` they came in place of the button just pressed. `problemOf` gives the key of what is wrong with them, or null. */
const Boxes = ({ boxes, takeFocus, problemOf = () => null, onDone }) => {
  const { t } = useTranslation();
  const [values, setValues] = useState({});
  const [invalid, setInvalid] = useState({});
  const root = useRef(null);
  useEffect(() => {
    if (takeFocus) root.current.querySelector("input").focus();
  }, [takeFocus]);
  const wrong = Object.values(invalid).find(Boolean) || problemOf(values);
  return (
    <form
      ref={root}
      className="ra-row"
      onSubmit={(event) => {
        event.preventDefault();
        onDone(values);
      }}
    >
      {boxes.map(({ key, label, invalidText, ...input }) => (
        <label key={key} className="ra-field">
          {label}
          <input
            {...input}
            value={values[key] || ""}
            aria-invalid={Boolean(invalid[key])}
            // Not onChange: text that is no number leaves the value empty, which React takes for no change.
            onInput={({ target }) => {
              setValues({ ...values, [key]: target.value });
              setInvalid({ ...invalid, [key]: !target.validity.valid && (invalidText || RA.BAD_DAY) });
            }}
          />
        </label>
      ))}
      <Button
        variation="secondary"
        size="medium"
        label={t(RA.CONTINUE)}
        type="submit"
        isDisabled={Boolean(wrong) || boxes.some(({ key }) => !values[key])}
      />
      {wrong && <p role="alert">{t(wrong)}</p>}
    </form>
  );
};

/** The control of one question. `onAnswer` gets the part of the choices it settles, `onSuggestion` the option picked of a suggestion. */
const StepQuestion = ({ step, flow, context, latestEnd, onAnswer, onSuggestion }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { template, schedule, spec, areas } = flow;
  const label = step.question ? suggestionLabel(step.question, t) : t(step.label);
  const pick = (options, onChoose) => <Choices label={label} options={options} onChoose={([{ value }]) => onChoose(value)} />;

  const dates = (onDone, takeFocus) => {
    const range = { type: "date", min: context.campaignStartDate, max: context.campaignEndDate };
    return (
      <Boxes
        boxes={[
          { ...range, key: "from", label: t(RA.FROM) },
          { ...range, key: "to", label: t(RA.TO) },
        ]}
        takeFocus={takeFocus}
        problemOf={({ from, to }) => wrongChoice({ period: RA.OPT_CUSTOM, from, to })}
        onDone={onDone}
      />
    );
  };

  if (step.question) {
    const { input, options = [] } = step.question;
    if (input === "DATE_RANGE") return dates((range) => onSuggestion(rangeOption(step.question, range)));
    return pick(
      options.map(({ code, text }) => ({ value: code, label: text })),
      (code) => onSuggestion(options.find((option) => option.code === code)),
    );
  }
  if (step.id === "area") {
    const options = [
      ...(spec.boundaryCodes?.length ? [{ value: SAME, label: sameAreas(flow, t) }] : []),
      ...(offersAll(template, "boundary") ? [{ value: ALL, label: t(RA.ALL_AREAS) }] : []),
      ...areas.filter(({ code }) => spec.boundaryCodes?.join() !== code).map((area) => ({ value: area.code, label: area.label })),
    ];
    return pick(options, (area) => onAnswer({ area }));
  }
  if (step.id === "period") {
    if (open) return dates(({ from, to }) => onAnswer({ period: RA.OPT_CUSTOM, from, to }), true);
    const week = lastWeek(context, now());
    const options = [
      { value: RA.OPT_CAMPAIGN, label: t(RA.OPT_CAMPAIGN) },
      ...(week ? [{ value: RA.OPT_WEEK, label: t(RA.OPT_WEEK) }] : []),
      { value: RA.OPT_CUSTOM, label: t(RA.CHAT_PICK_DATES) },
    ];
    return pick(options, (value) => {
      if (value === RA.OPT_CUSTOM) setOpen(true);
      else if (value === RA.OPT_WEEK) onAnswer({ period: RA.OPT_CUSTOM, ...week });
      else onAnswer({ period: value, from: "", to: "" });
    });
  }
  if (step.id === "cycle") {
    if (open || !offersAll(template, "cycle")) {
      const box = { key: "cycle", label, type: "number", min: "1", step: "1", invalidText: RA.BAD_CYCLE };
      return <Boxes boxes={[box]} takeFocus={open} onDone={({ cycle }) => onAnswer({ cycles: ONE, cycle })} />;
    }
    const had = spec.filters?.cycle?.values || [];
    const options = [
      ...(had.length > 1 ? [{ value: SAME, label: had.join(", ") }] : []),
      { value: ALL, label: t(RA.ALL_CYCLES) },
      { value: ONE, label: t(RA.ONE_CYCLE) },
    ];
    return pick(options, (value) => (value === ONE ? setOpen(true) : onAnswer({ cycles: value, cycle: "" })));
  }
  if (step.id === "format") {
    const formats = template.formats.filter((item) => context.formats.includes(item));
    return pick(
      formats.map((item) => ({ value: item, label: FORMATS[item.toLowerCase()] || item })),
      (format) => onAnswer({ format }),
    );
  }
  if (step.id === "repeat") {
    return pick(
      Object.entries(REPEATS).map(([value, key]) => ({ value, label: t(key) })),
      (repeat) => onAnswer({ repeat }),
    );
  }
  if (step.id === "date") return <Boxes boxes={[{ key: "date", label, type: "date", min: isoDay(now()) }]} onDone={onAnswer} />;
  if (step.id === "time") {
    const problemOf = ({ time }) => (inPast({ date: schedule.date, time }, now()) ? RA.NEED_FUTURE : null);
    return <Boxes boxes={[{ key: "time", label, type: "time" }]} problemOf={problemOf} onDone={onAnswer} />;
  }
  if (step.id === "until") {
    return (
      <>
        {isOver(context.campaignEndDate) && <p className="ra-note">{t(RA.SCHEDULE_ENDED_NOTE)}</p>}
        <Boxes boxes={[{ key: "until", label, type: "date", min: schedule.date, max: latestEnd }]} onDone={onAnswer} />
      </>
    );
  }
  // The service does not list the values of its other filters, so they are typed.
  return (
    <Boxes
      boxes={[{ key: "value", label, type: "text", maxLength: 128 }]}
      onDone={({ value }) => onAnswer({ filters: { [step.id]: value.trim() } })}
    />
  );
};

Boxes.propTypes = {
  boxes: PropTypes.arrayOf(PropTypes.object).isRequired,
  takeFocus: PropTypes.bool,
  problemOf: PropTypes.func,
  onDone: PropTypes.func.isRequired,
};
StepQuestion.propTypes = {
  step: PropTypes.shape({ id: PropTypes.string, label: PropTypes.string, question: PropTypes.object }).isRequired,
  flow: PropTypes.object.isRequired,
  context: PropTypes.object.isRequired,
  latestEnd: PropTypes.string,
  onAnswer: PropTypes.func.isRequired,
  onSuggestion: PropTypes.func.isRequired,
};

export default StepQuestion;
