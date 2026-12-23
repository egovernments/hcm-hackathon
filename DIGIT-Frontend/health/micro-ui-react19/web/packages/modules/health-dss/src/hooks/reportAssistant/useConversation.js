import { useState } from "react";
import { RA } from "../../configs/reportAssistant/keys";
import { interpret } from "../../services/reportAssistant/mockConversation";
import { nextPrompt } from "../../services/reportAssistant/mockData";

/** How the assistant starts, depending on how much the user has already said. */
const opening = ({ sentence, answers }, t) => {
  if (!sentence) return [{ who: "bot", text: t(RA.GREETING) }];
  return [
    { who: "me", text: sentence },
    { who: "bot", text: t(Object.keys(answers).length ? RA.UNDERSTOOD : RA.GREETING) },
  ];
};

/**
 * The state of one conversation: what has been answered, which columns are shown and what was
 * said. This is the one place that will call the conversation API.
 */
const useConversation = (choice, t) => {
  const { report } = choice;
  const [answers, setAnswers] = useState(choice.answers);
  const [columns, setColumns] = useState(choice.columns || report.columns.map((column) => column.key));
  const [log, setLog] = useState(() => opening(choice, t));

  const say = (...lines) => setLog((all) => [...all, ...lines]);
  const labelOf = (key) => t(report.columns.find((column) => column.key === key).label);
  const answerText = (id) => (id === "period" && answers.range) || t(answers[id]);

  /** An answer picked from the choices. `value` is a translation key, or the text of a date range. */
  const answer = (id, value) => {
    setAnswers((current) => ({ ...current, [id]: value }));
    say({ who: "me", text: id === "range" ? value : t(value) });
  };

  /** Forget one answer, so that it is asked again. */
  const forget = (prompt) => {
    const dropped = prompt.id === "period" ? [prompt.id, "range"] : [prompt.id];
    setAnswers((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !dropped.includes(key))));
    say({ who: "bot", text: `${t(RA.LETS_CHANGE)}: ${t(prompt.label).toLowerCase()}` });
  };

  /** Something typed by the user: apply what it asks for and say what changed. */
  const send = (text) => {
    const { answers: found, show, hide } = interpret(text, report, t);
    const changes = Object.entries(found).map(([id, value]) => `${t(report.prompts.find((prompt) => prompt.id === id).label)}: ${t(value)}`);
    if (show.length) changes.push(`${t(RA.ADDED)} ${show.map(labelOf).join(", ")}`);
    if (hide.length) changes.push(`${t(RA.REMOVED)} ${hide.map(labelOf).join(", ")}`);

    setAnswers((current) => ({ ...current, ...found, ...(found.period ? { range: undefined } : {}) }));
    if (show.length || hide.length) {
      setColumns((current) => [...current, ...show.filter((key) => !current.includes(key))].filter((key) => !hide.includes(key)));
    }
    say({ who: "me", text }, { who: "bot", text: changes.length ? `${t(RA.DONE)} ${changes.join(" · ")}` : t(RA.NOT_UNDERSTOOD) });
  };

  const prompt = nextPrompt(report, answers);
  const needsDates = answers.period === RA.OPT_CUSTOM && !answers.range;

  return { answers, columns, setColumns, log, prompt, needsDates, complete: !prompt && !needsDates, labelOf, answerText, answer, forget, send };
};

export default useConversation;
