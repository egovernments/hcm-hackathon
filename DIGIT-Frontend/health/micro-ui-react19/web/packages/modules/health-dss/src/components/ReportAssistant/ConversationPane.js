import React, { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, TextInput } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import Choices from "./Choices";
import Select from "./Select";

/** The custom date range question. With `takeFocus` it came in place of the option just picked. */
const DateRange = ({ start, end, min, max, takeFocus, onUse }) => {
  const { t } = useTranslation();
  const [dates, setDates] = useState({ from: start || "", to: end || "" });
  const set = (key) => (event) => setDates({ ...dates, [key]: event.target.value });
  const first = useRef(null);
  useEffect(() => {
    if (takeFocus) first.current.focus();
  }, [takeFocus]);

  return (
    // The browser itself says when a day is outside the campaign.
    <form
      className="ra-bubble ra-row"
      onSubmit={(event) => {
        event.preventDefault();
        onUse(`${dates.from} → ${dates.to}`);
      }}
    >
      <label className="ra-field">
        {t(RA.FROM)}
        <input ref={first} type="date" min={min} max={max} value={dates.from} onChange={set("from")} />
      </label>
      <label className="ra-field">
        {t(RA.TO)}
        <input type="date" min={min} max={max} value={dates.to} onChange={set("to")} />
      </label>
      <Button
        variation="secondary"
        size="medium"
        label={t(RA.USE_DATES)}
        type="submit"
        isDisabled={!dates.from || !dates.to || dates.from > dates.to}
      />
    </form>
  );
};

/** One part of what is understood, as a list to pick another answer from. Custom dates are filled in right under it. */
const Tag = ({ prompt, conversation, campaign }) => {
  const { t } = useTranslation();
  const { answers, answerText, pick, disabled } = conversation;
  const [dating, setDating] = useState(false);
  const root = useRef(null);
  const box = useRef(null);
  const [from, to] = (answers.range || "").split(" → ");
  // Dates outside the campaign are no start for others.
  const fits = from && !(from < campaign.start) && !(to > campaign.end);

  useEffect(() => {
    if (!dating) return undefined;
    const closeOutside = (event) => !box.current.contains(event.target) && setDating(false);
    document.addEventListener("mousedown", closeOutside);
    return () => document.removeEventListener("mousedown", closeOutside);
  }, [dating]);

  const close = () => {
    setDating(false);
    root.current.querySelector("button").focus();
  };
  const onKeyDown = (event) => {
    if (event.key !== "Escape") return;
    // The window behind it stays open.
    event.stopPropagation();
    close();
  };

  return (
    <div className="ra-tag" ref={root}>
      <Select
        tag
        label={t(prompt.label)}
        text={answerText(prompt.id)}
        options={prompt.options.map((option) => ({ value: option, label: t(option) }))}
        value={answers[prompt.id]}
        disabled={disabled}
        onChange={(value) => (value === RA.OPT_CUSTOM ? setDating(true) : pick(prompt.id, value))}
      />
      {dating && !disabled && (
        // Only the Escape key is handled here; the boxes inside are the controls.
        // eslint-disable-next-line jsx-a11y/no-static-element-interactions
        <div className="ra-tag-dates" ref={box} onKeyDown={onKeyDown}>
          <DateRange
            start={fits ? from : campaign.start}
            end={fits ? to : campaign.end}
            min={campaign.start}
            max={campaign.end}
            takeFocus
            onUse={(range) => {
              pick(prompt.id, RA.OPT_CUSTOM, range);
              close();
            }}
          />
        </div>
      )}
    </div>
  );
};

/** What is understood so far, each part a list to change it with. */
export const Tags = ({ report, conversation, campaign }) => (
  <div className="ra-tags">
    {report.prompts.map((prompt) => (
      <Tag key={prompt.id} prompt={prompt} conversation={conversation} campaign={campaign} />
    ))}
  </div>
);

/** The first question that has no answer yet. */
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
      <Tags report={report} conversation={conversation} campaign={campaign} />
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
  min: PropTypes.string,
  max: PropTypes.string,
  takeFocus: PropTypes.bool,
  onUse: PropTypes.func.isRequired,
};

const campaignDates = PropTypes.shape({ start: PropTypes.string, end: PropTypes.string }).isRequired;
const reportPrompts = PropTypes.shape({ prompts: PropTypes.array }).isRequired;

const tagState = PropTypes.shape({
  answers: PropTypes.object,
  answerText: PropTypes.func,
  /** Called with the question's id, the option and, for custom dates, the range. */
  pick: PropTypes.func,
  disabled: PropTypes.bool,
}).isRequired;

Tag.propTypes = { prompt: PropTypes.object.isRequired, conversation: tagState, campaign: campaignDates };
Tags.propTypes = { report: reportPrompts, conversation: tagState, campaign: campaignDates };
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
    pick: PropTypes.func,
    send: PropTypes.func,
  }).isRequired,
  campaign: campaignDates,
};

export default ConversationPane;
