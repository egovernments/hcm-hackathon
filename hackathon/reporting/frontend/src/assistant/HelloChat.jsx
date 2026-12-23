import PropTypes from "prop-types";
import { useState } from "react";
import { Button, TextInput } from "../ui";
import { findChoice, interpret } from "./mockConversation";

/** The greeting behind the floating chat button: find out which report is wanted. */
const HelloChat = ({ choices, ready, onPick, onClose }) => {
  const [typed, setTyped] = useState("");
  const [missed, setMissed] = useState(false);

  const send = (event) => {
    event.preventDefault();
    const sentence = typed.trim();
    const match = findChoice(sentence, choices);
    if (!match) {
      setMissed(true);
      return;
    }
    const { answers, hide } = interpret(sentence, match.report);
    const columns = (match.columns || match.report.columns.map((column) => column.key)).filter((key) => !hide.includes(key));
    onPick({ ...match, sentence, answers: { ...match.answers, ...answers }, columns });
  };

  return (
    <div className="ra-hello" role="dialog" aria-label="Chat with the report assistant">
      <header>
        <h2>Report Assistant</h2>
        <button type="button" className="ra-close" aria-label="Close chat" onClick={onClose}>
          ✕
        </button>
      </header>
      <div className="ra-thread" aria-live="polite">
        <p className="ra-bubble">Hi! 👋</p>
        {ready ? (
          <>
            <p className="ra-bubble">Which report do you need? Pick one, or ask in your own words, like “stock issued last week in Province A”.</p>
            <div className="ra-row">
              {choices.map((choice) => (
                <Button key={choice.name} variation="secondary" size="medium" label={choice.name} onClick={() => onPick(choice)} />
              ))}
            </div>
          </>
        ) : (
          <p className="ra-bubble">Choose a tenant and a campaign at the top of the page first, then I can help.</p>
        )}
        {missed && <p className="ra-bubble">I could not tell which report you mean. Try naming stock, children, households or user sync.</p>}
      </div>
      <form className="ra-composer" onSubmit={send}>
        <TextInput
          id="hello-input"
          name="hello-input"
          placeholder="Ask for a report"
          value={typed}
          disabled={!ready}
          onChange={(event) => setTyped(event.target.value)}
        />
        <Button variation="primary" size="medium" label="Send" type="submit" isDisabled={!ready || !typed.trim()} />
      </form>
    </div>
  );
};

HelloChat.propTypes = {
  choices: PropTypes.arrayOf(PropTypes.shape({ name: PropTypes.string, report: PropTypes.object })).isRequired,
  ready: PropTypes.bool.isRequired,
  onPick: PropTypes.func.isRequired,
  onClose: PropTypes.func.isRequired,
};

export default HelloChat;
