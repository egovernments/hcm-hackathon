import React, { useCallback, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, TextInput } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import { findChoice, interpret } from "../../services/reportAssistant/mockConversation";
import Choices from "./Choices";

/** The greeting window: find out which report is wanted, from a click or a sentence. */
const HelloChat = ({ choices, ready, greeting, onPick, onClose }) => {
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
        {greeting}
        <p className="ra-bubble">{t(ready ? RA.WHICH_REPORT : RA.CHOOSE_CAMPAIGN_FIRST)}</p>
        {ready && (
          <Choices
            label={t(RA.CHOOSE_REPORT)}
            options={choices.map(({ name }) => ({ value: name, label: name }))}
            onChoose={([{ value }]) => onPick(choices.find(({ name }) => name === value))}
          />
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

/** How long the button shows its greeting before shrinking, so that it does not cover the page. */
const GREETING_MS = 5000;

/** The floating chat button and the greeting window behind it. */
const ChatLauncher = ({ choices, ready, hidden, onPick, renderChat, renderGreeting }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [small, setSmall] = useState(false);
  const button = useRef(null);
  const [greeting, setGreeting] = useState(null);
  const [folded, setFolded] = useState(false);
  // The finding a greeting was about, which the chat then does not tell again.
  const [greetedInsight, setGreetedInsight] = useState("");
  const show = useCallback((chosen) => {
    setGreeting(chosen);
    if (chosen.insightId) setGreetedInsight(chosen.insightId);
  }, []);
  const fold = useCallback((hadFocus) => {
    setFolded(true);
    if (hadFocus) button.current.focus();
  }, []);
  const answer = (accepted) => {
    setGreeting(null);
    if (open && accepted) setOpen(false);
    else (button.current || document.querySelector("#chat-message, #hello-input"))?.focus();
  };
  const greet = () => renderGreeting?.({ greeting, folded, inChat: open, onGreet: show, onFold: fold, onAnswer: answer });

  useEffect(() => {
    const timer = setTimeout(() => setSmall(true), GREETING_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (greeting && (open || hidden)) setFolded(true);
  }, [greeting, open, hidden]);

  // Hidden, not removed, while a report is open: the greeting is then not repeated afterwards.
  if (hidden) return null;

  if (!open) {
    const waiting = greeting && folded;
    return (
      <>
        {greet()}
        <button
          type="button"
          ref={button}
          className={small ? "ra-launcher ra-launcher-small" : "ra-launcher"}
          aria-label={waiting ? `${t(RA.LAUNCHER)} ${greeting.text}` : t(RA.LAUNCHER)}
          onClick={() => setOpen(true)}
        >
          <span aria-hidden="true">💬</span>
          <span className="ra-launcher-text">{t(RA.LAUNCHER)}</span>
          {waiting && (
            <span className="ra-launcher-waiting" aria-hidden="true">
              1
            </span>
          )}
        </button>
      </>
    );
  }
  const pick = (choice) => {
    setOpen(false);
    onPick(choice);
  };
  // The service's chat takes the greeting window's place where there is one.
  const said = greeting && greet();
  const done = (followUp) => {
    setOpen(false);
    if (!followUp) return;
    setGreeting(followUp);
    setFolded(false);
  };
  if (renderChat) return renderChat({ onClose: () => setOpen(false), onDone: done, onPick: pick, greeting: said, greetedInsight });
  return <HelloChat choices={choices} ready={ready} greeting={said} onClose={() => setOpen(false)} onPick={pick} />;
};

const choiceList = PropTypes.arrayOf(PropTypes.shape({ name: PropTypes.string, report: PropTypes.object }));

HelloChat.propTypes = {
  choices: choiceList.isRequired,
  ready: PropTypes.bool.isRequired,
  greeting: PropTypes.node,
  onPick: PropTypes.func.isRequired,
  onClose: PropTypes.func.isRequired,
};

ChatLauncher.propTypes = {
  choices: choiceList.isRequired,
  ready: PropTypes.bool.isRequired,
  hidden: PropTypes.bool.isRequired,
  onPick: PropTypes.func.isRequired,
  renderChat: PropTypes.func,
  renderGreeting: PropTypes.func,
};

export default ChatLauncher;
