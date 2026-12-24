import React, { useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";

/** Asks to be told when an area's percentage falls below a number. `onAlert` answers whether it is set, and shows any error. */
const AlertForm = ({ column, disabled, onAlert }) => {
  const { t } = useTranslation();
  const [value, setValue] = useState("80");
  const [done, setDone] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setDone(await onAlert(Number(value)));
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
    </form>
  );
};

AlertForm.propTypes = { column: PropTypes.string.isRequired, disabled: PropTypes.bool.isRequired, onAlert: PropTypes.func.isRequired };

export default AlertForm;
