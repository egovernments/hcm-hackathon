import React, { useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { back, choicesMade, inPast, keptLines, nextStep, specOf, SUMMARY } from "../../../services/reportAssistant/ask";
import { now } from "../../../services/reportAssistant/clock";
import { fill } from "../../../services/reportAssistant/insights";
import { rowLimitOf } from "../../../services/reportAssistant/reportSpec";
import { formatNumber } from "../format";
import ErrorNote from "./ErrorNote";
import StepQuestion from "./StepQuestion";

/** All choices, each to be changed, with the number of rows, and the only buttons that create or schedule. */
const Summary = ({ client, context, steps, onAnswer, onGenerate, onSchedule, onEndRejected }) => {
  const { t, i18n } = useTranslation();
  const { flow } = steps;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const loaded = useLoad(
    // The answer that had nothing more to suggest is for this very request.
    useMemo(() => () => (flow.fresh ? Promise.resolve({ preview: flow.fresh }) : client.preview(specOf(flow))), [client, flow]),
  );
  const shown = loaded.data?.preview;
  const rows = shown?.estimate?.rows;
  const advisory = shown?.advisory;
  const pdfLimit = rowLimitOf(context, "PDF");
  const tooLong = flow.choices.format === "PDF" && rows > pdfLimit;
  const foot = useRef(null);
  // The number of rows arrives later and would push the buttons out of sight.
  useEffect(() => {
    foot.current.scrollIntoView({ block: "nearest" });
  }, [shown]);
  const canMake = shown && !tooLong && (!advisory || advisory.continueAllowed);

  const act = async (action) => {
    onAnswer();
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(error);
      if (error.params?.latestEndDate) onEndRejected(error.params.latestEndDate);
      setBusy(false);
    }
  };
  const createLabel = t(advisory ? RA.LARGE_CONTINUE : RA.CREATE_NOW);
  const create = () => act(async () => steps.made(createLabel, t(RA.STEPS_CREATED), await onGenerate(specOf(flow), Boolean(advisory))));
  const confirm = () => {
    // The time may have passed while the summary was open.
    if (inPast(flow.schedule, now())) steps.edit("time");
    else
      act(async () => {
        await onSchedule(specOf(flow), flow.schedule);
        steps.made(t(RA.CONFIRM_SCHEDULE), t(RA.STEPS_SCHEDULED));
      });
  };
  const ask = () => {
    onAnswer();
    steps.schedule(t(RA.SCHEDULE));
  };

  return (
    <>
      <ul className="ra-made">
        {choicesMade(flow, t).map(({ id, label, text, fixed }) => (
          <li key={id}>
            <button
              type="button"
              aria-label={`${fill(t(RA.CHANGE_CHOICE), { choice: label })}: ${text}`}
              disabled={busy || fixed}
              onClick={() => {
                onAnswer();
                steps.edit(id);
              }}
            >
              {label}: <strong>{text}</strong>
            </button>
          </li>
        ))}
      </ul>
      {keptLines(flow, t, i18n.language).map(([label, text]) => (
        <p key={label}>
          {label}: <strong>{text}</strong>
        </p>
      ))}
      <div role="status" className="ra-stack">
        {loaded.loading && <p>{t(RA.LOADING)}</p>}
        {rows > 0 && <p>{`${t(RA.ABOUT_ROWS)} ${formatNumber(rows, i18n.language)}`}</p>}
        {rows === 0 && <p className="ra-bubble">{t(RA.NO_ROWS)}</p>}
        {advisory && <p className="ra-bubble">{t(advisory.continueAllowed ? RA.STEPS_LARGE : RA.ERR_TOO_LARGE)}</p>}
        {tooLong && <p className="ra-bubble">{fill(t(RA.PDF_LIMIT), { limit: formatNumber(pdfLimit, i18n.language) })}</p>}
      </div>
      <ErrorNote error={loaded.error} onRetry={loaded.reload} />
      <ErrorNote error={failure} />
      {canMake && (
        <div className="ra-row">
          {flow.schedule && <Button variation="primary" size="medium" label={t(RA.CONFIRM_SCHEDULE)} isDisabled={busy} onClick={confirm} />}
          {rows !== 0 && (
            <Button
              variation={flow.schedule || advisory ? "secondary" : "primary"}
              size="medium"
              label={createLabel}
              isDisabled={busy}
              onClick={create}
            />
          )}
          {!flow.schedule && context.features.includes("SCHEDULE") && (
            <Button variation="secondary" size="medium" label={t(RA.SCHEDULE)} isDisabled={busy} onClick={ask} />
          )}
        </div>
      )}
      <div ref={foot} />
    </>
  );
};

/** What the thread asks for now: one question, the summary, or whether to repeat the report just made. */
const ReportSteps = ({ client, context, steps, takeFocus, onAnswer, onGenerate, onSchedule }) => {
  const { t } = useTranslation();
  const { flow } = steps;
  const root = useRef(null);
  const step = flow.choices && nextStep(flow);

  useEffect(() => {
    if (takeFocus()) root.current.querySelector("button, input")?.focus();
    // Once for each question: a new one is a new component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { followUp } = flow;
  const repeat = () => {
    onAnswer();
    const { spec } = followUp.run;
    steps.begin(spec, { said: t(followUp.yes), asking: false, format: spec.format, schedule: { repeat: "week" } });
  };

  const suggest = (option) => {
    onAnswer();
    steps.suggest(step.question, option);
  };

  return (
    // The question itself was read out as a line of the thread; its controls are not read as well.
    <div className="ra-asks ra-stack" ref={root} aria-live="off">
      {followUp && (
        <div className="ra-row">
          <Button variation="primary" size="medium" label={t(followUp.yes)} onClick={repeat} />
          <Button variation="secondary" size="medium" label={t(RA.GREET_NO)} onClick={() => steps.decline(t(RA.GREET_NO))} />
        </div>
      )}
      {step?.id === SUMMARY && (
        <Summary
          client={client}
          context={context}
          steps={steps}
          onAnswer={onAnswer}
          onGenerate={onGenerate}
          onSchedule={onSchedule}
          onEndRejected={steps.setLatestEnd}
        />
      )}
      {step && step.id !== SUMMARY && (
        <>
          <StepQuestion
            step={step}
            flow={flow}
            context={context}
            latestEnd={steps.latestEnd}
            onAnswer={(patch) => {
              onAnswer();
              steps.answer(step.id, patch);
            }}
            onSuggestion={suggest}
          />
          <div className="ra-row">
            {step.question && (
              <button type="button" className="ra-insight-toggle" onClick={() => suggest(null)}>
                {t(RA.SKIP)}
              </button>
            )}
            {(!step.question || flow.editing) && (
              <button
                type="button"
                className="ra-insight-toggle"
                onClick={() => {
                  onAnswer();
                  steps.back();
                }}
              >
                {t(back(flow) ? RA.BACK : RA.ACTION_CANCEL)}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
};

const flowType = PropTypes.shape({ choices: PropTypes.object, followUp: PropTypes.object });
const shared = {
  client: PropTypes.object.isRequired,
  context: PropTypes.object.isRequired,
  steps: PropTypes.shape({ flow: flowType }).isRequired,
  onAnswer: PropTypes.func.isRequired,
  onGenerate: PropTypes.func.isRequired,
  onSchedule: PropTypes.func.isRequired,
};

Summary.propTypes = { ...shared, onEndRejected: PropTypes.func.isRequired };
ReportSteps.propTypes = { ...shared, takeFocus: PropTypes.func.isRequired };

export default ReportSteps;
