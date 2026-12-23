import React, { useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, TextInput } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import { findChoice, interpret } from "../../services/reportAssistant/mockConversation";

/** The greeting window: find out which report is wanted, from a click or a sentence. */
const HelloChat = ({ choices, ready, onPick, onClose }) => {
  const { t } = useTranslation();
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
    const { answers, hide } = interpret(sentence, match.report, t);
    const columns = (match.columns || match.report.columns.map((column) => column.key)).filter((key) => !hide.includes(key));
    onPick({ ...match, sentence, answers: { ...match.answers, ...answers }, columns });
  };

  return (
    <div className="ra-hello" role="dialog" aria-label={t(RA.TITLE)}>
      <header>
        <h2>{t(RA.TITLE)}</h2>
        <button type="button" className="ra-close" aria-label={t(RA.CLOSE)} onClick={onClose}>
          ✕
        </button>
      </header>
      <div className="ra-thread" aria-live="polite">
        <p className="ra-bubble">{t(RA.HI)}</p>
        <p className="ra-bubble">{t(ready ? RA.WHICH_REPORT : RA.CHOOSE_CAMPAIGN_FIRST)}</p>
        {ready && (
          <div className="ra-row">
            {choices.map((choice) => (
              <Button key={choice.name} variation="secondary" size="medium" label={choice.name} onClick={() => onPick(choice)} />
            ))}
          </div>
        )}
        {missed && <p className="ra-bubble">{t(RA.NOT_UNDERSTOOD_REPORT)}</p>}
      </div>
      <form className="ra-composer" onSubmit={send}>
        <TextInput
          id="hello-input"
          name="hello-input"
          placeholder={t(RA.ASK_PLACEHOLDER)}
          value={typed}
          disabled={!ready}
          onChange={(event) => setTyped(event.target.value)}
        />
        <Button variation="primary" size="medium" label={t(RA.SEND)} type="submit" isDisabled={!ready || !typed.trim()} />
      </form>
    </div>
  );
};

/** The floating chat button and the greeting window behind it. */
const ChatLauncher = ({ choices, ready, onPick }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <button type="button" className="ra-launcher" onClick={() => setOpen(true)}>
        <span aria-hidden="true">💬</span> {t(RA.LAUNCHER)}
      </button>
    );
  }
  return (
    <HelloChat
      choices={choices}
      ready={ready}
      onClose={() => setOpen(false)}
      onPick={(choice) => {
        setOpen(false);
        onPick(choice);
      }}
    />
  );
};

const choiceList = PropTypes.arrayOf(PropTypes.shape({ name: PropTypes.string, report: PropTypes.object }));

HelloChat.propTypes = {
  choices: choiceList.isRequired,
  ready: PropTypes.bool.isRequired,
  onPick: PropTypes.func.isRequired,
  onClose: PropTypes.func.isRequired,
};

ChatLauncher.propTypes = {
  choices: choiceList.isRequired,
  ready: PropTypes.bool.isRequired,
  onPick: PropTypes.func.isRequired,
};

export default ChatLauncher;
