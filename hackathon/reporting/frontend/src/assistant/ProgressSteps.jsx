import PropTypes from "prop-types";
import { useEffect, useState } from "react";

const STEPS = ["Understanding your request", "Checking your access", "Counting rows", "Preparing the preview"];
const STEP_MS = 250;

/** What happens between the last answer and the preview. Timed here; the real API will report it. */
const ProgressSteps = ({ onDone }) => {
  const [step, setStep] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => (step < STEPS.length - 1 ? setStep(step + 1) : onDone()), STEP_MS);
    return () => clearTimeout(timer);
  }, [step, onDone]);

  return (
    <ol className="ra-steps" aria-label="Preparing your report">
      {STEPS.map((label, index) => (
        <li key={label} className={index < step ? "ra-step-done" : index === step ? "ra-step-now" : undefined}>
          {label}
        </li>
      ))}
    </ol>
  );
};

ProgressSteps.propTypes = { onDone: PropTypes.func.isRequired };

export default ProgressSteps;
