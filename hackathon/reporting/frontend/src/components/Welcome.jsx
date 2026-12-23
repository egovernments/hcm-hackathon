import PropTypes from "prop-types";
import { Button, Card } from "../ui";

const SUGGESTIONS = [
  { title: "Coverage", question: "Coverage by ward, lowest first" },
  { title: "Stock in hand", question: "Stock in hand by health facility" },
  { title: "Households", question: "List all registered households" },
  { title: "User sync", question: "User sync for the last 7 days, all areas" },
];

/** What an empty conversation shows: what to ask, one click away. */
const Welcome = ({ onAsk, onManual, disabled }) => (
  <Card className="welcome">
    <h2>What report do you need?</h2>
    <p className="muted">Ask in plain words, or start with one of these.</p>
    <div className="suggestions">
      {SUGGESTIONS.map(({ title, question }) => (
        <button key={title} type="button" className="suggestion" disabled={disabled} onClick={() => onAsk(question)}>
          <strong>{title}</strong>
          <span>{question}</span>
        </button>
      ))}
    </div>
    <Button label="Start without chat" variation="link" isDisabled={disabled} onClick={onManual} />
  </Card>
);

Welcome.propTypes = {
  onAsk: PropTypes.func.isRequired,
  onManual: PropTypes.func.isRequired,
  disabled: PropTypes.bool,
};

export default Welcome;
