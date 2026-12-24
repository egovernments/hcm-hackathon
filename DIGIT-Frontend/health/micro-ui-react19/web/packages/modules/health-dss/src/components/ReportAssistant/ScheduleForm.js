import React, { useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import Select from "./Select";
import { isoDay } from "./format";
import { now } from "../../services/reportAssistant/clock";

const REPEATS = { once: RA.ONCE, day: RA.DAILY, week: RA.WEEKLY, month: RA.MONTHLY };
const DAY_MS = 86400000;

/**
 * When the report should run: once, or repeatedly until a date. When the campaign has ended the user
 * chooses that date; `latestEnd` is the last one the service allows, once it has said so. `initial` are answers to start from.
 */
const ScheduleForm = ({ initial, ended, latestEnd, disabled, onSchedule }) => {
  const { t } = useTranslation();
  const tomorrow = isoDay(new Date(now().getTime() + DAY_MS));
  const [form, setForm] = useState({ repeat: "once", date: tomorrow, time: "08:00", until: ended ? "" : tomorrow, ...initial });
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });
  const repeating = form.repeat !== "once";

  const problem = () => {
    if (!form.date || !form.time) return RA.NEED_DATE_TIME;
    if (new Date(`${form.date}T${form.time}`) <= now()) return RA.NEED_FUTURE;
    if (repeating && !form.until) return RA.NEED_END_DATE;
    if (repeating && form.until < form.date) return RA.BAD_END;
    return null;
  };
  const error = problem();

  const submit = (event) => {
    event.preventDefault();
    const parts = [t(REPEATS[form.repeat]), form.date, form.time];
    if (repeating) parts.push(`${t(RA.UNTIL)} ${form.until}`);
    onSchedule(parts.join(" · "), form);
  };

  return (
    <form className="ra-schedule" onSubmit={submit}>
      <Select
        label={t(RA.HOW_OFTEN)}
        options={Object.entries(REPEATS).map(([value, key]) => ({ value, label: t(key) }))}
        value={form.repeat}
        onChange={(repeat) => setForm({ ...form, repeat })}
      />
      <label className="ra-field">
        {t(repeating ? RA.STARTING : RA.DATE)}
        <input type="date" min={isoDay(now())} value={form.date} onChange={set("date")} />
      </label>
      <label className="ra-field">
        {t(RA.TIME)}
        <input type="time" value={form.time} onChange={set("time")} />
      </label>
      {repeating && (
        <label className="ra-field">
          {t(RA.UNTIL)}
          <input type="date" min={form.date} max={latestEnd} value={form.until} onChange={set("until")} />
        </label>
      )}
      {ended && <p className="ra-note">{t(RA.SCHEDULE_ENDED_NOTE)}</p>}
      {error && <p role="alert">{t(error)}</p>}
      <Button variation="primary" label={t(RA.CONFIRM_SCHEDULE)} type="submit" isDisabled={disabled || Boolean(error)} />
    </form>
  );
};

ScheduleForm.propTypes = {
  initial: PropTypes.object,
  ended: PropTypes.bool,
  latestEnd: PropTypes.string,
  disabled: PropTypes.bool,
  onSchedule: PropTypes.func.isRequired,
};

export default ScheduleForm;
