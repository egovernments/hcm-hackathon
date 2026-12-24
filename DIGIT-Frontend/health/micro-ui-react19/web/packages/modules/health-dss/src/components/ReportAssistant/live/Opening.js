import React from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";

/** One thing worth knowing in a new chat and what can be done about it. Only its words are left once the user has asked something. */
const Opening = ({ line: { text, question, report, templateCode }, onAsk, onReport, onOpen, onNext }) => {
  const { t } = useTranslation();
  const words = <p className="ra-bubble">{text}</p>;
  if (!question && !report && !templateCode && !onNext) return <>{words}</>;
  return (
    <>
      {words}
      <div className="ra-row">
        {question && <Button variation="primary" size="medium" label={t(RA.LOOK_CLOSER)} onClick={() => onAsk(question)} />}
        {report && <Button variation="secondary" size="medium" label={t(RA.CREATE_REPORT)} onClick={() => onReport(report)} />}
        {templateCode && <Button variation="secondary" size="medium" label={t(RA.USAGE_OPEN)} onClick={() => onOpen(templateCode)} />}
        {onNext && (
          <button type="button" className="ra-insight-toggle" onClick={onNext}>
            {t(RA.SHOW_ANOTHER)}
          </button>
        )}
      </div>
    </>
  );
};

Opening.propTypes = {
  line: PropTypes.shape({ text: PropTypes.string, question: PropTypes.string, report: PropTypes.object, templateCode: PropTypes.string }).isRequired,
  onAsk: PropTypes.func.isRequired,
  onReport: PropTypes.func.isRequired,
  onOpen: PropTypes.func.isRequired,
  onNext: PropTypes.func,
};

export default Opening;
