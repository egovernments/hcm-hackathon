import React, { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../configs/reportAssistant/keys";

const STEPS = [RA.STEP_UNDERSTAND, RA.STEP_ACCESS, RA.STEP_COUNT, RA.STEP_PREVIEW];
const STEP_MS = 250;

/** What happens between the last answer and the preview. Timed here; the real API will report it. */
const ProgressSteps = ({ onDone }) => {
  const { t } = useTranslation();
  const [step, setStep] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => (step < STEPS.length - 1 ? setStep(step + 1) : onDone()), STEP_MS);
    return () => clearTimeout(timer);
  }, [step, onDone]);

  const stateOf = (index) => {
    if (index < step) return "ra-step-done";
    return index === step ? "ra-step-now" : undefined;
  };

  return (
    <ol className="ra-steps" aria-label={t(RA.STEP_PREVIEW)}>
      {STEPS.map((key, index) => (
        <li key={key} className={stateOf(index)}>
          {t(key)}
        </li>
      ))}
    </ol>
  );
};

ProgressSteps.propTypes = { onDone: PropTypes.func.isRequired };

export default ProgressSteps;
