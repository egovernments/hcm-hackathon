import { useState } from "react";
import PropTypes from "prop-types";
import { Button, TextInput } from "../ui";

/** The question box, fixed at the bottom of the screen. */
const Composer = ({ onSend, disabled }) => {
  const [text, setText] = useState("");

  const submit = (event) => {
    event.preventDefault();
    const question = text.trim();
    if (!question || disabled) return;
    setText("");
    onSend(question);
  };

  return (
    <form className="composer" onSubmit={submit}>
      <div className="composer-inner">
        <TextInput
          type="text"
          name="question"
          placeholder="Type your question"
          maxlength={2000}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit" label="Send" size="medium" isDisabled={disabled || !text.trim()} />
      </div>
    </form>
  );
};

Composer.propTypes = {
  onSend: PropTypes.func.isRequired,
  disabled: PropTypes.bool,
};

export default Composer;
