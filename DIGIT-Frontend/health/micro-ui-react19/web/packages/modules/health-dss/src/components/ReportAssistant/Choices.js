import React, { useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, CheckBox } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import { asDropdown } from "../../services/reportAssistant/chat";
import Select from "./Select";

/** Options to pick from: a few as buttons, more as a drop-down, and tick boxes when several may be picked. */
const Choices = ({ label, options, multiple, disabled, onChoose }) => {
  const { t } = useTranslation();
  const [picked, setPicked] = useState([]);
  const chosen = options.filter(({ value }) => picked.includes(value));
  const go = (
    <Button variation="secondary" size="medium" label={t(RA.CONTINUE)} isDisabled={disabled || !chosen.length} onClick={() => onChoose(chosen)} />
  );

  if (multiple) {
    return (
      <div className="ra-choices" role="group" aria-label={label}>
        <span>{label}</span>
        {options.map(({ value, label: name }) => (
          <CheckBox
            key={value}
            label={name}
            checked={picked.includes(value)}
            disabled={disabled}
            onChange={() => setPicked(picked.includes(value) ? picked.filter((item) => item !== value) : [...picked, value])}
          />
        ))}
        {go}
      </div>
    );
  }
  if (asDropdown(options)) {
    return (
      <div className="ra-choices">
        <Select label={label} options={options} value={picked[0]} placeholder={label} disabled={disabled} onChange={(value) => setPicked([value])} />
        {chosen[0]?.description && <p className="ra-note">{chosen[0].description}</p>}
        {go}
      </div>
    );
  }
  return (
    <div className="ra-row" role="group" aria-label={label}>
      {options.map((option) => (
        <Button
          key={option.value}
          variation="secondary"
          size="medium"
          label={option.label}
          isDisabled={disabled}
          onClick={() => onChoose([option])}
        />
      ))}
    </div>
  );
};

Choices.propTypes = {
  label: PropTypes.string.isRequired,
  options: PropTypes.arrayOf(PropTypes.shape({ value: PropTypes.string, label: PropTypes.string, description: PropTypes.string })).isRequired,
  multiple: PropTypes.bool,
  disabled: PropTypes.bool,
  onChoose: PropTypes.func.isRequired,
};

export default Choices;
