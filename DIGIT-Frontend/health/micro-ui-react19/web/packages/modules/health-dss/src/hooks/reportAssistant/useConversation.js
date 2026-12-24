import { useState } from "react";
import { RA } from "../../configs/reportAssistant/keys";
import { interpret } from "../../services/reportAssistant/mockConversation";
import { fill } from "../../services/reportAssistant/insights";
import { answerLine, defaultAnswers } from "../../services/reportAssistant/answers";

/** How the assistant starts, depending on whether the user has already asked for something. */
const opening = ({ sentence, answers, report }, t) => {
  const hello = fill(t(RA.CAN_ANSWER), { report: t(report.description) });
  if (!sentence) return [{ who: "bot", text: hello }];
  return [
    { who: "me", text: sentence },
    { who: "bot", text: Object.keys(answers).length ? t(RA.UNDERSTOOD) : hello },
  ];
};

/**
 * The state of one conversation: what has been answered, which columns are shown and what was
 * said. This is the one place that will call the conversation API. With `choice.explicit` nothing is answered
 * for the user: each open question is asked in turn.
 */
const useConversation = (choice, t) => {
  const { report, explicit } = choice;
  const [answers, setAnswers] = useState(() => ({ ...(!explicit && defaultAnswers(report)), ...choice.answers }));
  const [asking, setAsking] = useState(null);
  const [columns, setColumns] = useState(choice.columns || report.columns.map((column) => column.key));
  const [log, setLog] = useState(() => opening(choice, t));

  const say = (...lines) => setLog((all) => [...all, ...lines]);
  const labelOf = (key) => t(report.columns.find((column) => column.key === key).label);
  const answerText = (id) => (id === "period" && answers.range) || t(answers[id] || RA.NOT_CHOSEN);

  /** An answer picked from the choices. `value` is a translation key, or the text of a date range. */
  const answer = (id, value) => {
    const isRange = id === "range";
    // A new period replaces any dates chosen before.
    setAnswers((current) => ({ ...current, ...(id === "period" ? { range: undefined } : {}), [id]: value }));
    setAsking(null);
    say({ who: "me", text: answerLine(t(isRange ? RA.A_PERIOD : report.prompts.find((item) => item.id === id).label), isRange ? value : t(value)) });
  };

  /** Takes over the answers given elsewhere. */
  const adopt = (given) => {
    setAnswers((current) => ({ ...current, ...given }));
    setAsking(null);
  };

  /** Ask one question again. The preview keeps the current answer until a new one is picked. */
  const change = (prompt) => {
    setAsking(prompt.id);
    say({ who: "bot", text: `${t(RA.LETS_CHANGE)}: ${t(prompt.label).toLowerCase()}` });
  };

  /** Something typed by the user: apply what it asks for and say what changed. */
  const send = (text) => {
    const { answers: found, show, hide } = interpret(text, report, t);
    const changes = Object.entries(found).map(([id, value]) => `${t(report.prompts.find((prompt) => prompt.id === id).label)}: ${t(value)}`);
    if (show.length) changes.push(`${t(RA.ADDED)} ${show.map(labelOf).join(", ")}`);
    if (hide.length) changes.push(`${t(RA.REMOVED)} ${hide.map(labelOf).join(", ")}`);

    setAnswers((current) => ({ ...current, ...found, ...(found.period ? { range: undefined } : {}) }));
    setAsking(null);
    if (show.length || hide.length) {
      setColumns((current) => [...current, ...show.filter((key) => !current.includes(key))].filter((key) => !hide.includes(key)));
    }
    say({ who: "me", text }, { who: "bot", text: changes.length ? `${t(RA.DONE)} ${changes.join(" · ")}` : t(RA.NOT_UNDERSTOOD) });
  };

  const prompt = report.prompts.find((item) => (asking ? item.id === asking : !answers[item.id])) || null;
  const needsDates = answers.period === RA.OPT_CUSTOM && !answers.range;

  return { answers, columns, setColumns, log, prompt, needsDates, labelOf, answerText, answer, adopt, change, send, asking: Boolean(asking) };
};

export default useConversation;
