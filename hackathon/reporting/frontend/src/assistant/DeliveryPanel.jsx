import PropTypes from "prop-types";
import { useState } from "react";
import { Button } from "../ui";
import { FORMATS, PDF_ROW_LIMIT } from "./files";
import Select from "./Select";

const REPEATS = { once: "Once", day: "Every day", week: "Every week", month: "Every month" };
const REPEAT_OPTIONS = Object.entries(REPEATS).map(([value, label]) => ({ value, label }));

const isoDay = (date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

/** Download the report now, or set when it should run. */
const DeliveryPanel = ({ disabled, rows, onDownload, onSchedule }) => {
  const [format, setFormat] = useState("xlsx");
  const tooLong = rows > PDF_ROW_LIMIT;
  // A filter change can make the report too long for the format already picked.
  const chosen = tooLong && format === "pdf" ? "xlsx" : format;
  const tomorrow = isoDay(new Date(Date.now() + 86400000));
  const [form, setForm] = useState({ repeat: "once", date: tomorrow, time: "08:00", until: tomorrow });
  const [open, setOpen] = useState(false);
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });
  const repeating = form.repeat !== "once";

  const today = isoDay(new Date());
  const problem =
    (!form.date || !form.time ? "Choose a date and a time." : "") ||
    (new Date(`${form.date}T${form.time}`) <= new Date() ? "Choose a time in the future." : "") ||
    (repeating && form.until < form.date ? "The end date must be on or after the start date." : "");

  const schedule = (event) => {
    event.preventDefault();
    const when = repeating ? `${REPEATS[form.repeat]} at ${form.time} from ${form.date} until ${form.until}` : `Once on ${form.date} at ${form.time}`;
    onSchedule(`${when} (${FORMATS[chosen]})`, chosen);
  };

  return (
    <div className="ra-delivery">
      <fieldset className="ra-row">
        <legend>File type · about {rows.toLocaleString("en-IN")} rows</legend>
        {Object.entries(FORMATS).map(([value, label]) => (
          <label key={value} className="ra-choice">
            <input
              type="radio"
              name="format"
              value={value}
              checked={chosen === value}
              disabled={value === "pdf" && tooLong}
              onChange={() => setFormat(value)}
            />
            {label}
          </label>
        ))}
        {tooLong && <span className="ra-note">PDF is offered for up to {PDF_ROW_LIMIT} rows. Narrow the dates or area to use it.</span>}
      </fieldset>
      <div className="ra-row">
        <Button variation="primary" label="Download now" onClick={() => onDownload(chosen)} isDisabled={disabled} />
        <Button variation="secondary" label="Schedule it" isDisabled={disabled} onClick={() => setOpen(!open)} />
      </div>
      {open && !disabled && (
        <form className="ra-schedule" onSubmit={schedule}>
          <Select label="How often" options={REPEAT_OPTIONS} value={form.repeat} onChange={(repeat) => setForm({ ...form, repeat })} />
          <label className="ra-field">
            {repeating ? "Starting" : "Date"}
            <input type="date" min={today} value={form.date} onChange={set("date")} />
          </label>
          <label className="ra-field">
            Time
            <input type="time" value={form.time} onChange={set("time")} />
          </label>
          {repeating && (
            <label className="ra-field">
              Until
              <input type="date" min={form.date} value={form.until} onChange={set("until")} />
            </label>
          )}
          {problem && <p role="alert">{problem}</p>}
          <Button variation="primary" label="Confirm schedule" type="submit" isDisabled={Boolean(problem)} />
        </form>
      )}
    </div>
  );
};

DeliveryPanel.propTypes = {
  disabled: PropTypes.bool,
  rows: PropTypes.number.isRequired,
  onDownload: PropTypes.func.isRequired,
  onSchedule: PropTypes.func.isRequired,
};

export default DeliveryPanel;
