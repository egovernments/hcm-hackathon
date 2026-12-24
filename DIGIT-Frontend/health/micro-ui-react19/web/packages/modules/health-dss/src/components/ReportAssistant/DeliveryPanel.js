import React, { useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import { FORMATS, PDF_ROW_LIMIT } from "../../services/reportAssistant/files";
import { fill } from "../../services/reportAssistant/insights";
import ScheduleForm from "./ScheduleForm";
import { formatNumber } from "./format";

/**
 * Pick a file type, preselected only when the user already chose one in the chat, then download now
 * or set when the report should run. `rows` is left out while it is not known;
 * `initialSchedule` opens the schedule form with those answers. `empty` leaves nothing to create now, but it can still be scheduled.
 */
const DeliveryPanel = ({
  disabled,
  empty,
  rows,
  formats = Object.keys(FORMATS),
  downloadLabel = RA.DOWNLOAD_NOW,
  canSchedule = true,
  ended,
  latestEnd,
  onDownload,
  onSchedule,
  pdfLimit = PDF_ROW_LIMIT,
  initialFormat = "",
  initialSchedule,
}) => {
  const { t, i18n } = useTranslation();
  const [format, setFormat] = useState(formats.includes(initialFormat) ? initialFormat : "");
  const [scheduling, setScheduling] = useState(Boolean(initialSchedule));
  const tooLong = rows > pdfLimit;
  // A filter change can make the report too long for the format already picked.
  const chosen = tooLong && format === "pdf" ? "" : format;

  return (
    <div className="ra-delivery">
      <fieldset className="ra-row" aria-describedby={chosen ? undefined : "format-hint"}>
        <legend>
          {t(RA.FILE_TYPE)}
          {rows !== undefined && ` · ${t(RA.ABOUT_ROWS)} ${formatNumber(rows, i18n.language)}`}
        </legend>
        {Object.entries(FORMATS)
          .filter(([value]) => formats.includes(value))
          .map(([value, label]) => (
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
        {tooLong && <span className="ra-note">{fill(t(RA.PDF_LIMIT), { limit: formatNumber(pdfLimit, i18n.language) })}</span>}
        {!chosen && (
          <span id="format-hint" className="ra-note">
            {t(RA.FORMAT_HINT)}
          </span>
        )}
      </fieldset>
      <div className="ra-row">
        <Button variation="primary" label={t(downloadLabel)} isDisabled={disabled || !chosen || empty} onClick={() => onDownload(chosen)} />
        {canSchedule ? (
          <Button variation="secondary" label={t(RA.SCHEDULE)} isDisabled={disabled || !chosen} onClick={() => setScheduling(!scheduling)} />
        ) : (
          <span className="ra-note">{t(RA.SCHEDULE_OFF_ROLE)}</span>
        )}
      </div>
      {scheduling && chosen && (
        <ScheduleForm
          initial={initialSchedule}
          ended={ended}
          latestEnd={latestEnd}
          disabled={disabled}
          onSchedule={(when, form) => onSchedule(`${when} (${FORMATS[chosen]})`, chosen, form)}
        />
      )}
    </div>
  );
};

DeliveryPanel.propTypes = {
  disabled: PropTypes.bool,
  empty: PropTypes.bool,
  rows: PropTypes.number,
  formats: PropTypes.arrayOf(PropTypes.string),
  downloadLabel: PropTypes.string,
  pdfLimit: PropTypes.number,
  initialFormat: PropTypes.string,
  initialSchedule: PropTypes.object,
  canSchedule: PropTypes.bool,
  ended: PropTypes.bool,
  latestEnd: PropTypes.string,
  onDownload: PropTypes.func.isRequired,
  onSchedule: PropTypes.func.isRequired,
};

export default DeliveryPanel;
