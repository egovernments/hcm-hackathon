import React, { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, TextInput } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";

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

/** The chat side of the assistant: what is understood so far, the thread and the text box. */
const ConversationPane = ({ report, conversation, campaign, prepared }) => {
  const { t } = useTranslation();
  const { answers, log, prompt, needsDates, complete, answerText, answer, forget, send } = conversation;
  const [typed, setTyped] = useState("");
  const end = useRef(null);

  useEffect(() => {
    end.current.scrollIntoView({ block: "nearest" });
  }, [log, prompt, needsDates, prepared]);

  const submit = (event) => {
    event.preventDefault();
    send(typed.trim());
    setTyped("");
  };

  return (
    <section className="ra-chat" aria-label={t(RA.CONVERSATION)}>
      <div className="ra-tags">
        {report.prompts
          .filter((item) => answers[item.id])
          .map((item) => (
            <button key={item.id} type="button" title={t(RA.LETS_CHANGE)} onClick={() => forget(item)}>
              <span>{t(item.label)}</span> {answerText(item.id)} ✕
            </button>
          ))}
      </div>
      <div className="ra-thread" aria-live="polite">
        {log.map((line, index) => (
          // Lines are only ever added, so their position identifies them.
          <p key={index} className={line.who === "me" ? "ra-bubble ra-mine" : "ra-bubble"}>
            {line.text}
          </p>
        ))}
        {needsDates && <DateRange start={campaign.start} end={campaign.end} onUse={(range) => answer("range", range)} />}
        {!needsDates && prompt && (
          <div className="ra-turn" key={prompt.id}>
            <p className="ra-bubble">{t(prompt.text)}</p>
            <div className="ra-row">
              {prompt.options.map((option) => (
                <Button key={option} variation="secondary" size="medium" label={t(option)} onClick={() => answer(prompt.id, option)} />
              ))}
            </div>
          </div>
        )}
        {complete && prepared && <p className="ra-bubble">{t(RA.PREVIEW_READY)}</p>}
        <div ref={end} />
      </div>
      <form className="ra-composer" onSubmit={submit}>
        <TextInput
          id="chat-answer"
          name="chat-answer"
          placeholder={t(complete ? RA.REFINE_PLACEHOLDER : RA.ANSWER_PLACEHOLDER)}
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

ConversationPane.propTypes = {
  report: PropTypes.shape({ prompts: PropTypes.array }).isRequired,
  conversation: PropTypes.shape({
    answers: PropTypes.object,
    log: PropTypes.array,
    prompt: PropTypes.object,
    needsDates: PropTypes.bool,
    complete: PropTypes.bool,
    answerText: PropTypes.func,
    answer: PropTypes.func,
    forget: PropTypes.func,
    send: PropTypes.func,
  }).isRequired,
  campaign: PropTypes.shape({ start: PropTypes.string, end: PropTypes.string }).isRequired,
  prepared: PropTypes.bool.isRequired,
};

export default ConversationPane;
