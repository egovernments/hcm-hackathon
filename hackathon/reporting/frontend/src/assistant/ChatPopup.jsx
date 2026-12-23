import PropTypes from "prop-types";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, TextInput } from "../ui";
import DeliveryPanel from "./DeliveryPanel";
import HowCalculated from "./HowCalculated";
import PreviewEditor from "./PreviewEditor";
import ProgressSteps from "./ProgressSteps";
import { estimateRows, nextPrompt } from "./mockApi";
import { ANSWER_LABELS, interpret } from "./mockConversation";

const EXAMPLES = ["last week", "only Province B", "remove ward"];

/** How the assistant starts, depending on how much the user has already said. */
const opening = ({ report, name, sentence, answers }) => {
  const known = Object.keys(answers).length;
  if (sentence) {
    return [
      { who: "me", text: sentence },
      { who: "bot", text: known ? "Got it. What I understood is shown in the tags above." : `Sure, a ${name} report.` },
    ];
  }
  return [{ who: "bot", text: `Hi! Let's build your ${report.name.toLowerCase()} report.` }];
};

/**
 * The assistant for one report: the conversation on one side, the live preview on the other.
 * Anything already said, or saved in a template, is not asked again.
 */
const ChatPopup = ({ choice, campaign, onClose, onDownload, onSchedule, onSaveTemplate }) => {
  const { report } = choice;
  const [answers, setAnswers] = useState(choice.answers);
  const [title, setTitle] = useState(choice.name);
  const [columns, setColumns] = useState(choice.columns || report.columns.map((item) => item.key));
  const [log, setLog] = useState(() => opening(choice));
  const [typed, setTyped] = useState("");
  const [dates, setDates] = useState({ from: campaign.start, to: campaign.end });
  const [prepared, setPrepared] = useState(false);
  const end = useRef(null);
  const panel = useRef(null);

  const prompt = nextPrompt(report, answers);
  const custom = answers.period === "Custom dates" && !answers.range;
  const complete = !prompt && !custom;
  const rows = estimateRows(report, answers);
  const finishPreparing = useCallback(() => setPrepared(true), []);

  useEffect(() => {
    panel.current.focus();
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    end.current.scrollIntoView({ block: "nearest" });
  }, [log, prompt, custom, prepared]);

  const say = (...lines) => setLog((all) => [...all, ...lines]);

  const answer = (id, value) => {
    setAnswers((current) => ({ ...current, [id]: value }));
    say({ who: "me", text: value });
  };

  // Forget one answer, so it is asked again.
  const forget = (id) => {
    setAnswers((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id && !(id === "period" && key === "range"))));
    say({ who: "bot", text: `Let's change ${ANSWER_LABELS[id].toLowerCase()}.` });
  };

  const send = (text) => {
    const { answers: found, show, hide } = interpret(text, report);
    const changes = Object.entries(found).map(([id, value]) => `${ANSWER_LABELS[id]}: ${value}`);
    const labelOf = (key) => report.columns.find((item) => item.key === key).label;
    if (show.length) changes.push(`added ${show.map(labelOf).join(", ")}`);
    if (hide.length) changes.push(`removed ${hide.map(labelOf).join(", ")}`);

    setAnswers((current) => ({ ...current, ...found, ...(found.period ? { range: undefined } : {}) }));
    if (show.length || hide.length) {
      setColumns((current) => [...current, ...show.filter((key) => !current.includes(key))].filter((key) => !hide.includes(key)));
    }
    say(
      { who: "me", text },
      {
        who: "bot",
        text: changes.length ? `Done. ${changes.join(" · ")}.` : `I could not follow that. In this prototype try "${EXAMPLES.join('", "')}".`,
      },
    );
    setTyped("");
  };

  return (
    <div className="ra-overlay">
      <div className="ra-popup" role="dialog" aria-modal="true" ref={panel} tabIndex={-1} aria-label={`${choice.name} assistant`}>
        <header>
          <div>
            <h2>{choice.name}</h2>
            <p className="ra-note">
              {campaign.name} ({campaign.number})
            </p>
          </div>
          <button type="button" className="ra-close" aria-label="Close assistant" onClick={onClose}>
            ✕
          </button>
        </header>

        <div className="ra-split">
          <section className="ra-chat" aria-label="Conversation">
            <div className="ra-tags">
              {report.prompts
                .filter((item) => answers[item.id])
                .map((item) => {
                  const value = (item.id === "period" && answers.range) || answers[item.id];
                  return (
                    <button key={item.id} type="button" aria-label={`Change ${ANSWER_LABELS[item.id]}: ${value}`} onClick={() => forget(item.id)}>
                      <span>{ANSWER_LABELS[item.id]}</span> {value} ✕
                    </button>
                  );
                })}
            </div>
            <div className="ra-thread" aria-live="polite">
              {log.map((line, index) => (
                <p key={index} className={line.who === "me" ? "ra-bubble ra-mine" : "ra-bubble"}>
                  {line.text}
                </p>
              ))}
              {custom && (
                <div className="ra-bubble ra-row">
                  <label className="ra-field">
                    From
                    <input type="date" value={dates.from} onChange={(event) => setDates({ ...dates, from: event.target.value })} />
                  </label>
                  <label className="ra-field">
                    To
                    <input type="date" value={dates.to} onChange={(event) => setDates({ ...dates, to: event.target.value })} />
                  </label>
                  <Button
                    variation="secondary"
                    size="medium"
                    label="Use these dates"
                    isDisabled={!dates.from || !dates.to || dates.from > dates.to}
                    onClick={() => answer("range", `${dates.from} to ${dates.to}`)}
                  />
                </div>
              )}
              {!custom && prompt && (
                <div className="ra-turn" key={prompt.id}>
                  <p className="ra-bubble">{prompt.text}</p>
                  <div className="ra-row">
                    {prompt.options.map((option) => (
                      <Button key={option} variation="secondary" size="medium" label={option} onClick={() => answer(prompt.id, option)} />
                    ))}
                  </div>
                </div>
              )}
              {complete && prepared && <p className="ra-bubble">Your preview is ready. Tell me what to change, or download it.</p>}
              <div ref={end} />
            </div>
            <form
              className="ra-composer"
              onSubmit={(event) => {
                event.preventDefault();
                send(typed.trim());
              }}
            >
              <TextInput
                id="chat-answer"
                name="chat-answer"
                placeholder={complete ? "e.g. only Province B, remove ward" : "Type your answer or pick a choice"}
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
              />
              <Button variation="primary" size="medium" label="Send" type="submit" isDisabled={!typed.trim()} />
            </form>
          </section>

          <section className="ra-result" aria-label="Preview">
            {!complete && (
              <div className="ra-waiting">
                <p>Your preview will appear here.</p>
                <p className="ra-note">
                  {report.prompts.filter((item) => answers[item.id]).length} of {report.prompts.length} questions answered
                </p>
              </div>
            )}
            {complete && !prepared && <ProgressSteps onDone={finishPreparing} />}
            {complete && prepared && (
              <div className="ra-stack">
                <PreviewEditor
                  report={report}
                  title={title}
                  columns={columns}
                  onTitle={setTitle}
                  onColumns={setColumns}
                  onSaveTemplate={() => onSaveTemplate({ name: title.trim(), base: report.id, answers, columns })}
                />
                <HowCalculated report={report} answers={answers} columns={columns} rows={rows} />
                <DeliveryPanel
                  disabled={!title.trim() || columns.length === 0}
                  rows={rows}
                  onDownload={(format) => onDownload({ report, name: title.trim(), columns, format, rows })}
                  onSchedule={(when, format) => onSchedule({ name: title.trim(), when, format })}
                />
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};

ChatPopup.propTypes = {
  choice: PropTypes.shape({
    report: PropTypes.object,
    name: PropTypes.string,
    sentence: PropTypes.string,
    answers: PropTypes.object,
    columns: PropTypes.array,
  }).isRequired,
  campaign: PropTypes.shape({ name: PropTypes.string, number: PropTypes.string, start: PropTypes.string, end: PropTypes.string }).isRequired,
  onClose: PropTypes.func.isRequired,
  onDownload: PropTypes.func.isRequired,
  onSchedule: PropTypes.func.isRequired,
  onSaveTemplate: PropTypes.func.isRequired,
};

export default ChatPopup;
