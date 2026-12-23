import React, { useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import { FORMATS, PDF_ROW_LIMIT } from "../../services/reportAssistant/files";
import ScheduleForm from "./ScheduleForm";
import { formatNumber } from "./format";

/** Pick a file type, then download now or set when the report should run. */
const DeliveryPanel = ({ disabled, rows, onDownload, onSchedule }) => {
  const { t, i18n } = useTranslation();
  const [format, setFormat] = useState("xlsx");
  const [scheduling, setScheduling] = useState(false);
  const tooLong = rows > PDF_ROW_LIMIT;
  // A filter change can make the report too long for the format already picked.
  const chosen = tooLong && format === "pdf" ? "xlsx" : format;

  return (
    <div className="ra-delivery">
      <fieldset className="ra-row">
        <legend>
          {t(RA.FILE_TYPE)} · {t(RA.ABOUT_ROWS)} {formatNumber(rows, i18n.language)}
        </legend>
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
        {tooLong && <span className="ra-note">{t(RA.PDF_LIMIT)}</span>}
      </fieldset>
      <div className="ra-row">
        <Button variation="primary" label={t(RA.DOWNLOAD_NOW)} isDisabled={disabled} onClick={() => onDownload(chosen)} />
        <Button variation="secondary" label={t(RA.SCHEDULE)} isDisabled={disabled} onClick={() => setScheduling(!scheduling)} />
      </div>
      {scheduling && !disabled && <ScheduleForm onSchedule={(when) => onSchedule(`${when} (${FORMATS[chosen]})`, chosen)} />}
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
