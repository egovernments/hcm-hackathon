import React, { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, TextInput } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import Choices from "./Choices";

/** The custom date range question. */
const DateRange = ({ start, end, onUse }) => {
  const { t } = useTranslation();
  const [dates, setDates] = useState({ from: start || "", to: end || "" });
  const set = (key) => (event) => setDates({ ...dates, [key]: event.target.value });

  return (
    <div className="ra-bubble ra-row">
      <label className="ra-field">
        {t(RA.FROM)}
        <input type="date" value={dates.from} onChange={set("from")} />
      </label>
      <label className="ra-field">
        {t(RA.TO)}
        <input type="date" value={dates.to} onChange={set("to")} />
      </label>
      <Button
        variation="secondary"
        size="medium"
        label={t(RA.USE_DATES)}
        isDisabled={!dates.from || !dates.to || dates.from > dates.to}
        onClick={() => onUse(`${dates.from} → ${dates.to}`)}
      />
    </div>
  );
};

/** What is understood so far, each part a button that asks for it again. */
export const Tags = ({ report, conversation }) => {
  const { t } = useTranslation();
  return (
    <div className="ra-tags" aria-live="polite">
      {report.prompts.map((item) => (
        <button key={item.id} type="button" title={t(RA.LETS_CHANGE)} onClick={() => conversation.change(item)}>
          <span>{t(item.label)}</span> {conversation.answerText(item.id)} ▾
        </button>
      ))}
    </div>
  );
};

/** The question of the tag being changed. */
export const Question = ({ conversation, campaign }) => {
  const { t } = useTranslation();
  const { prompt, needsDates, answer } = conversation;
  if (needsDates) return <DateRange start={campaign.start} end={campaign.end} onUse={(range) => answer("range", range)} />;
  if (!prompt) return null;
  return (
    <div className="ra-turn" key={prompt.id}>
      <p className="ra-bubble">{t(prompt.text)}</p>
      <Choices
        label={t(prompt.label)}
        options={prompt.options.map((option) => ({ value: option, label: t(option) }))}
        onChoose={([{ value }]) => answer(prompt.id, value)}
      />
    </div>
  );
};

/** The chat side of the assistant: what is understood so far, the thread and the text box. */
const ConversationPane = ({ report, conversation, campaign }) => {
  const { t } = useTranslation();
  const { log, prompt, needsDates, send } = conversation;
  const [typed, setTyped] = useState("");
  const end = useRef(null);

  useEffect(() => {
    end.current.scrollIntoView({ block: "nearest" });
  }, [log, prompt, needsDates]);

  const submit = (event) => {
    event.preventDefault();
    send(typed.trim());
    setTyped("");
  };

  return (
    <section className="ra-chat" aria-label={t(RA.CONVERSATION)}>
      <Tags report={report} conversation={conversation} />
      <div className="ra-thread" aria-live="polite">
        {log.map((line, index) => (
          // Lines are only ever added, so their position identifies them.
          <p key={index} className={line.who === "me" ? "ra-bubble ra-mine" : "ra-bubble"}>
            {line.text}
          </p>
        ))}
        <Question conversation={conversation} campaign={campaign} />
        <div ref={end} />
      </div>
      <form className="ra-composer" onSubmit={submit}>
        <TextInput
          id="chat-answer"
          name="chat-answer"
          placeholder={t(prompt || needsDates ? RA.ANSWER_PLACEHOLDER : RA.REFINE_PLACEHOLDER)}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
        <Button variation="primary" size="medium" label={t(RA.SEND)} type="submit" isDisabled={!typed.trim()} />
      </form>
    </section>
  );
};

DateRange.propTypes = {
  start: PropTypes.string,
  end: PropTypes.string,
  onUse: PropTypes.func.isRequired,
};

const campaignDates = PropTypes.shape({ start: PropTypes.string, end: PropTypes.string }).isRequired;
const reportPrompts = PropTypes.shape({ prompts: PropTypes.array }).isRequired;

Tags.propTypes = { report: reportPrompts, conversation: PropTypes.shape({ change: PropTypes.func, answerText: PropTypes.func }).isRequired };
Question.propTypes = {
  conversation: PropTypes.shape({ prompt: PropTypes.object, needsDates: PropTypes.bool, answer: PropTypes.func }).isRequired,
  campaign: campaignDates,
};
ConversationPane.propTypes = {
  report: reportPrompts,
  conversation: PropTypes.shape({
    answers: PropTypes.object,
    log: PropTypes.array,
    prompt: PropTypes.object,
    needsDates: PropTypes.bool,
    answerText: PropTypes.func,
    answer: PropTypes.func,
    change: PropTypes.func,
    send: PropTypes.func,
  }).isRequired,
  campaign: campaignDates,
};

export default ConversationPane;
