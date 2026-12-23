import PropTypes from "prop-types";
import { useState } from "react";
import { Button, TextInput } from "../ui";

/** The greeting behind the floating chat button: find out which report is wanted. */
const HelloChat = ({ choices, ready, onPick, onClose }) => {
  const [typed, setTyped] = useState("");
  const [missed, setMissed] = useState(false);

  const send = (event) => {
    event.preventDefault();
    const words = typed.trim().toLowerCase();
    const match = choices.find((choice) => choice.name.toLowerCase().includes(words));
    if (words && match) onPick(match);
    else setMissed(true);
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
            <p className="ra-bubble">Which report do you need today?</p>
            <div className="ra-row">
              {choices.map((choice) => (
                <Button key={choice.name} variation="secondary" size="medium" label={choice.name} onClick={() => onPick(choice)} />
              ))}
            </div>
          </>
        ) : (
          <p className="ra-bubble">Choose a tenant and a campaign at the top of the page first, then I can help.</p>
        )}
        {missed && <p className="ra-bubble">In this prototype please pick one of the reports above.</p>}
      </div>
      <form className="ra-composer" onSubmit={send}>
        <TextInput
          id="hello-input"
          name="hello-input"
          placeholder="Type a report name"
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
  choices: PropTypes.arrayOf(PropTypes.shape({ name: PropTypes.string })).isRequired,
  ready: PropTypes.bool.isRequired,
  onPick: PropTypes.func.isRequired,
  onClose: PropTypes.func.isRequired,
};

export default HelloChat;
