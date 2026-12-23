import React from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../configs/reportAssistant/keys";
import ReportIcon, { reportKind } from "./ReportIcon";

/** One report to create: an icon, its name, what it holds and the action. */
const Tile = ({ name, description, code, template, onClick }) => {
  const { t } = useTranslation();
  const action = t(template ? RA.USE_TEMPLATE : RA.CREATE_REPORT);
  const kind = template ? "template" : reportKind(code);
  return (
    <button type="button" className={`ra-tile ra-tile-${kind}`} aria-label={`${action}: ${name}`} onClick={onClick}>
      <span className="ra-badge" aria-hidden="true">
        <ReportIcon kind={kind} />
      </span>
      <strong>{name}</strong>
      <span className="ra-note">{description}</span>
      <span className="ra-go" aria-hidden="true">
        {action} <span className="ra-arrow">→</span>
      </span>
    </button>
  );
};

Tile.propTypes = {
  name: PropTypes.string.isRequired,
  description: PropTypes.string.isRequired,
  code: PropTypes.string,
  template: PropTypes.bool,
  onClick: PropTypes.func.isRequired,
};

export default Tile;
