import PropTypes from "prop-types";
import { useEffect, useRef, useState } from "react";
import { Button, TextInput } from "../ui";
import DeliveryPanel from "./DeliveryPanel";
import PreviewEditor from "./PreviewEditor";
import { estimateRows, nextPrompt } from "./mockApi";

const THINKING_MS = 500;

/**
 * The assistant for one report: asks what it still needs, shows an editable preview, then
 * downloads or schedules. A template arrives with some answers already filled in.
 */
const ChatPopup = ({ choice, campaign, onClose, onDownload, onSchedule, onSaveTemplate }) => {
  const { report } = choice;
  const [answers, setAnswers] = useState(choice.answers);
  const [title, setTitle] = useState(choice.name);
  const [columns, setColumns] = useState(choice.columns || report.columns.map((item) => item.key));
  const [typed, setTyped] = useState("");
  const [hint, setHint] = useState("");
  const [dates, setDates] = useState({ from: campaign.start, to: campaign.end });
  const [thinking, setThinking] = useState(true);
  const end = useRef(null);
  const panel = useRef(null);

  const prompt = nextPrompt(report, answers);
  const custom = answers.period === "Custom dates" && !answers.range;
  const ready = !prompt && !custom;

  useEffect(() => {
    panel.current.focus();
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // A short pause before each reply, so the conversation reads naturally.
  useEffect(() => {
    setThinking(true);
    const timer = setTimeout(() => setThinking(false), THINKING_MS);
    return () => clearTimeout(timer);
  }, [answers]);

  useEffect(() => {
    end.current.scrollIntoView({ block: "nearest" });
  }, [answers, thinking]);

  const answer = (id, value) => {
    setHint("");
    setAnswers((current) => ({ ...current, [id]: value }));
  };

  // Forget one answer and every answer given after it.
  const change = (id) => {
    setAnswers((current) => {
      const keys = Object.keys(current);
      const kept = keys.slice(0, keys.indexOf(id)).filter((key) => key !== "range");
      return Object.fromEntries(kept.map((key) => [key, current[key]]));
    });
  };

  const sendTyped = (event) => {
    event.preventDefault();
    const match = prompt?.options.find((option) => option.toLowerCase() === typed.trim().toLowerCase());
    if (match) answer(prompt.id, match);
    else setHint("In this prototype please pick one of the choices. The real assistant will understand your own words.");
    setTyped("");
  };

  const answered = report.prompts.filter((item) => answers[item.id]);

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
        <div className="ra-thread" aria-live="polite">
          <p className="ra-bubble">Hi! I will ask a few things, then show you a preview of your {report.name.toLowerCase()} report.</p>
          {answered.map((item) => (
            <div key={item.id} className="ra-turn">
              <p className="ra-bubble">{item.text}</p>
              <p className="ra-bubble ra-mine">
                {item.id === "period" && answers.range ? answers.range : answers[item.id]}
                <Button variation="link" label="Change" onClick={() => change(item.id)} />
              </p>
            </div>
          ))}
          {thinking && (
            <div className="ra-bubble ra-typing" role="progressbar" aria-label="The assistant is replying">
              <span />
              <span />
              <span />
            </div>
          )}
          {!thinking && custom && (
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
          {!thinking && !custom && prompt && (
            <div className="ra-turn">
              <p className="ra-bubble">{prompt.text}</p>
              <div className="ra-row">
                {prompt.options.map((option) => (
                  <Button key={option} variation="secondary" size="medium" label={option} onClick={() => answer(prompt.id, option)} />
                ))}
              </div>
            </div>
          )}
          {hint && <p className="ra-bubble">{hint}</p>}
          {!thinking && ready && (
            <div className="ra-turn">
              <p className="ra-bubble">Here is your preview. Change anything you like, then download it or schedule it.</p>
              <PreviewEditor
                report={report}
                title={title}
                columns={columns}
                onTitle={setTitle}
                onColumns={setColumns}
                onSaveTemplate={() => onSaveTemplate({ name: title.trim(), base: report.id, answers, columns })}
              />
              <DeliveryPanel
                disabled={!title.trim() || columns.length === 0}
                rows={estimateRows(report, answers)}
                onDownload={(format) => onDownload({ report, name: title.trim(), columns, format, rows: estimateRows(report, answers) })}
                onSchedule={(when, format) => onSchedule({ name: title.trim(), when, format })}
              />
            </div>
          )}
          <div ref={end} />
        </div>
        <form className="ra-composer" onSubmit={sendTyped}>
          <TextInput
            id="chat-answer"
            name="chat-answer"
            placeholder={prompt ? "Type your answer or pick a choice" : "Use the preview above to make changes"}
            value={typed}
            disabled={!prompt || custom}
            onChange={(event) => setTyped(event.target.value)}
          />
          <Button variation="primary" size="medium" label="Send" type="submit" isDisabled={!prompt || custom || !typed.trim()} />
        </form>
      </div>
    </div>
  );
};

ChatPopup.propTypes = {
  choice: PropTypes.shape({ report: PropTypes.object, name: PropTypes.string, answers: PropTypes.object, columns: PropTypes.array }).isRequired,
  campaign: PropTypes.shape({ name: PropTypes.string, number: PropTypes.string, start: PropTypes.string, end: PropTypes.string }).isRequired,
  onClose: PropTypes.func.isRequired,
  onDownload: PropTypes.func.isRequired,
  onSchedule: PropTypes.func.isRequired,
  onSaveTemplate: PropTypes.func.isRequired,
};

export default ChatPopup;
