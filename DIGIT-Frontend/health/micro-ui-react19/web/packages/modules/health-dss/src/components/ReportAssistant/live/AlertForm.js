import React, { useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import ErrorNote from "./ErrorNote";

/** Asks to be told when an area's percentage falls below a number. */
const AlertForm = ({ column, disabled, onAlert }) => {
  const { t } = useTranslation();
  const [value, setValue] = useState("80");
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState(null);

  const submit = async (event) => {
    event.preventDefault();
    setFailure(null);
    try {
      await onAlert(Number(value));
      setDone(true);
    } catch (error) {
      setFailure(error);
    }
  };

  return (
    <form className="ra-row" onSubmit={submit}>
      <label className="ra-field">
        {`${t(RA.ALERT_BELOW)} ${column}`}
        <input
          type="number"
          min="0"
          max="100"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setDone(false);
          }}
        />
      </label>
      <Button variation="secondary" size="medium" type="submit" label={t(RA.ALERT_ME)} isDisabled={disabled || value === ""} />
      {done && <p role="status">{t(RA.ALERT_SET)}</p>}
      <ErrorNote error={failure} />
    </form>
  );
};

AlertForm.propTypes = { column: PropTypes.string.isRequired, disabled: PropTypes.bool.isRequired, onAlert: PropTypes.func.isRequired };

export default AlertForm;
