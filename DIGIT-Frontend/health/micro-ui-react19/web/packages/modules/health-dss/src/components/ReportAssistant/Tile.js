import React from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../configs/reportAssistant/keys";

/** One report to create: an icon, its name, what it holds and the action. */
const Tile = ({ name, description, template, onClick }) => {
  const { t } = useTranslation();
  const action = t(template ? RA.USE_TEMPLATE : RA.CREATE_REPORT);
  return (
    <button type="button" className={template ? "ra-tile ra-tile-template" : "ra-tile"} aria-label={`${action}: ${name}`} onClick={onClick}>
      <span className="ra-badge" aria-hidden="true">
        {template ? "★" : name.charAt(0)}
      </span>
      <strong>{name}</strong>
      <span className="ra-note">{description}</span>
      <span className="ra-go" aria-hidden="true">
        {action} →
      </span>
    </button>
  );
};

Tile.propTypes = {
  name: PropTypes.string.isRequired,
  description: PropTypes.string.isRequired,
  template: PropTypes.bool,
  onClick: PropTypes.func.isRequired,
};

export default Tile;
