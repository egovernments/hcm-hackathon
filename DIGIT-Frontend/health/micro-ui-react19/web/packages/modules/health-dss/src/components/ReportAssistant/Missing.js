import React from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../configs/reportAssistant/keys";

/** Names what is still to choose, next to the button that waits for it. */
const Missing = ({ choices }) => {
  const { t } = useTranslation();
  return (
    <span role="status" className="ra-missing">
      {choices.length > 0 && `${t(RA.STILL_CHOOSE)}: ${choices.map(({ label }) => t(label)).join(", ")}`}
    </span>
  );
};

Missing.propTypes = { choices: PropTypes.arrayOf(PropTypes.shape({ label: PropTypes.string })).isRequired };

export default Missing;
