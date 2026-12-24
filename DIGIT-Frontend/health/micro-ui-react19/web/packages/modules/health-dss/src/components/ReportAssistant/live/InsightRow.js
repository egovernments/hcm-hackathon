import React from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import { headline } from "../../../services/reportAssistant/insights";
import { labelOf } from "../../../services/reportAssistant/reportSpec";

/** One finding: the figure to notice, what it means, and what can be done about it. */
const InsightRow = ({ card, nameOf, locale, onLook, onReport, onDismiss }) => {
  const { t } = useTranslation();
  const { figure, caption, share, sentence } = headline(card, nameOf, t);
  const worst = card.values?.worstBoundaryCode;

  return (
    <li className="ra-insight">
      {figure && (
        <div className="ra-insight-figure" aria-hidden="true">
          <strong>{figure}</strong>
          <span>{caption}</span>
          <span className="ra-insight-bar">
            <span style={{ width: `${share}%` }} />
          </span>
        </div>
      )}
      <div className="ra-insight-text">
        <h3>{sentence || labelOf(t, card.titleCode)}</h3>
        {worst ? (
          <p>
            {t(RA.INSIGHTS_WORST)}: <strong>{nameOf(worst)}</strong>, {t(RA.INSIGHTS_GAP).replace("{points}", card.values.worstGapPct)}
          </p>
        ) : (
          !sentence && <p>{card.text}</p>
        )}
        <p className="ra-note">
          {t(RA.INSIGHTS_AS_OF)} {new Date(card.computedAt).toLocaleDateString(locale.replace("_", "-"), { dateStyle: "medium" })}
        </p>
      </div>
      <div className="ra-insight-actions">
        {onReport && <Button variation="primary" size="medium" label={t(RA.INSIGHTS_REPORT)} onClick={onReport} />}
        {onLook && <Button variation="secondary" size="medium" label={t(RA.INSIGHTS_LOOK).replace("{area}", nameOf(worst))} onClick={onLook} />}
      </div>
      <button type="button" className="ra-insight-dismiss" aria-label={t(RA.INSIGHTS_GOT_IT)} title={t(RA.INSIGHTS_GOT_IT)} onClick={onDismiss}>
        ×
      </button>
    </li>
  );
};

InsightRow.propTypes = {
  card: PropTypes.object.isRequired,
  nameOf: PropTypes.func.isRequired,
  locale: PropTypes.string.isRequired,
  onLook: PropTypes.func,
  onReport: PropTypes.func,
  onDismiss: PropTypes.func.isRequired,
};

export default InsightRow;
