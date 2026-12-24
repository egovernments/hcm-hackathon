import React, { useCallback, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../configs/reportAssistant/keys";
import useConversation from "../../hooks/reportAssistant/useConversation";
import { estimateRows } from "../../services/reportAssistant/mockData";
import ConversationPane from "./ConversationPane";
import DeliveryPanel from "./DeliveryPanel";
import HowCalculated from "./HowCalculated";
import PreviewEditor from "./PreviewEditor";
import ProgressSteps from "./ProgressSteps";

/**
 * The assistant for one report: the conversation on one side, the live preview on the other.
 * A preview shows at once with the usual choices; what was said or saved in a template replaces them.
 */
const AssistantPopup = ({ choice, campaign, onClose, onDownload, onSchedule, onSaveTemplate }) => {
  const { t } = useTranslation();
  const { report } = choice;
  const conversation = useConversation(choice, t);
  const { answers, columns, setColumns, needsDates, labelOf, answerText } = conversation;
  const [title, setTitle] = useState(choice.name);
  const [prepared, setPrepared] = useState(false);
  const panel = useRef(null);
  const rows = estimateRows(report, answers);
  const finishPreparing = useCallback(() => setPrepared(true), []);
  const name = title.trim();

  useEffect(() => {
    panel.current.focus();
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="ra-overlay">
      <div className="ra-popup" role="dialog" aria-modal="true" ref={panel} tabIndex={-1} aria-label={choice.name}>
        <header>
          <div>
            <h2>{choice.name}</h2>
            <p className="ra-note">
              {campaign.name} ({campaign.number})
            </p>
          </div>
          <button type="button" className="ra-close" aria-label={t(RA.CLOSE)} onClick={onClose}>
            ✕
          </button>
        </header>

        <div className="ra-split">
          <ConversationPane report={report} conversation={conversation} campaign={campaign} />
          <section className="ra-result" aria-label={t(RA.PREVIEW)}>
            {!prepared && <ProgressSteps onDone={finishPreparing} />}
            {prepared && (
              <div className="ra-stack">
                <PreviewEditor
                  report={report}
                  title={title}
                  columns={columns}
                  onTitle={setTitle}
                  onColumns={setColumns}
                  onSaveTemplate={() => onSaveTemplate({ name, base: report.id, answers, columns })}
                />
                <HowCalculated report={report} answerText={answerText} columnNames={columns.map(labelOf)} rows={rows} />
                <DeliveryPanel
                  disabled={!name || columns.length === 0 || needsDates}
                  rows={rows}
                  onDownload={(format) => onDownload({ report, name, columns, format, rows })}
                  onSchedule={(when, format) => onSchedule({ name, when, format, reportId: report.id, columns, rows })}
                />
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};

AssistantPopup.propTypes = {
  choice: PropTypes.shape({
    report: PropTypes.object,
    name: PropTypes.string,
    sentence: PropTypes.string,
    answers: PropTypes.object,
    columns: PropTypes.array,
  }).isRequired,
  campaign: PropTypes.shape({ name: PropTypes.string, number: PropTypes.string, start: PropTypes.string, end: PropTypes.string }).isRequired,
  onClose: PropTypes.func.isRequired,
  onDownload: PropTypes.func.isRequired,
  onSchedule: PropTypes.func.isRequired,
  onSaveTemplate: PropTypes.func.isRequired,
};

export default AssistantPopup;
