import React, { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, TextInput } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import { chosenFormat, formReply, formText, isComplete, runButton, specOfButton, SUPPORTED_BUTTONS } from "../../../services/reportAssistant/chat";
import { labelOf } from "../../../services/reportAssistant/reportSpec";
import Choices from "../Choices";
import ErrorNote from "./ErrorNote";
import ReportSteps from "./ReportSteps";

/** The questions a reply asks as a form. */
const ChatForm = ({ action, disabled, userId, onSend }) => {
  const { t } = useTranslation();
  const [values, setValues] = useState({});
  const set = (key, value) => setValues((all) => ({ ...all, [key]: value }));

  return (
    <form
      className="ra-bubble ra-row"
      onSubmit={(event) => {
        event.preventDefault();
        onSend(formReply(action, values, userId), formText(action, values, (code) => labelOf(t, code)) || t(RA.SEND));
      }}
    >
      {action.fields.map((field) => {
        const label = labelOf(t, field.labelCode);
        if (field.kind === "date_range") {
          return ["from", "to"].map((end) => (
            <label key={`${field.key}-${end}`} className="ra-field">
              {t(end === "from" ? RA.FROM : RA.TO)}
              <input
                type="date"
                value={values[field.key]?.[end] || ""}
                onChange={(e) => set(field.key, { ...values[field.key], [end]: e.target.value })}
              />
            </label>
          ));
        }
        if (!field.options) return null;
        return (
          <label key={field.key} className="ra-field">
            {label}
            <select value={values[field.key] || field.default || ""} onChange={(e) => set(field.key, e.target.value)}>
              {!field.default && <option value="" />}
              {field.options.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.text || option.code}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      <Button variation="secondary" size="medium" label={t(RA.SEND)} type="submit" isDisabled={disabled || !isComplete(action, values)} />
    </form>
  );
};

/** What the last reply offers: choices, forms and buttons. Older replies keep only their words. */
const Actions = ({ message, disabled, userId, onReply, onButton }) => {
  const { t } = useTranslation();
  const buttons = (message.actions || []).map((action, index) => {
    if (action.kind === "form") {
      return <ChatForm key={action.id} action={action} disabled={disabled} userId={userId} onSend={onReply} />;
    }
    if (action.kind === "choice") {
      const asked = action.labelCode;
      return (
        <Choices
          key={action.id}
          label={asked && t(asked) !== asked ? t(asked) : t(action.multiple ? RA.CHOOSE_SEVERAL : RA.CHOOSE_OPTION)}
          options={action.options.map(({ code, text }) => ({ value: code, label: text || code }))}
          multiple={action.multiple}
          disabled={disabled}
          onChoose={(picked) =>
            onReply({ actionId: action.id, optionCodes: picked.map(({ value }) => value) }, picked.map(({ label }) => label).join(", "))
          }
        />
      );
    }
    if (!SUPPORTED_BUTTONS.includes(action.action)) return null;
    // A large report can only be created on purpose, and sometimes not at all.
    const large = action.action === "GENERATE_REPORT" ? message.preview?.advisory : null;
    if (large && !large.continueAllowed) return null;
    return (
      <Button
        // A reply's buttons have no id of their own and never change order.
        key={index}
        // Beside a large report nothing is the obvious next step, so no button is made to look like it.
        variation={message.preview?.advisory ? "secondary" : "primary"}
        size="medium"
        label={large ? t(RA.CHAT_CREATE_ANYWAY) : labelOf(t, action.labelCode || action.action)}
        isDisabled={disabled}
        onClick={() => onButton(action, message)}
      />
    );
  });
  return <>{buttons}</>;
};

const isQuestion = ({ kind }) => kind === "form" || kind === "choice";

/**
 * The words of a chat, what its last reply offers, and the text box. `previewed` is the reply whose
 * report is on show: beside that report only its questions are asked, as the pane has the buttons.
 * "Create report" asks for what is missing in the thread; only the buttons under its summary create or schedule.
 */
const ChatThread = ({
  id,
  client,
  chat,
  lines = chat.lines,
  previewed,
  onOpenPreview,
  context,
  locale,
  userId,
  intro,
  children,
  onGenerate,
  onSchedule,
  onSave,
  onOpenReport,
}) => {
  const { t } = useTranslation();
  const { busy, error, clearError, steps } = chat;
  const [typed, setTyped] = useState("");
  const [done, setDone] = useState("");
  const [failure, setFailure] = useState(null);
  const end = useRef(null);
  // Someone who types keeps the text box; after a button the next question gets the keyboard.
  const typing = useRef(false);
  const last = lines[lines.length - 1];

  useEffect(() => {
    end.current.scrollIntoView({ block: "nearest" });
  }, [lines.length, busy, error, failure, done]);

  /** An error or a "saved" belongs to the last thing the user did. */
  const clear = () => {
    setFailure(null);
    setDone("");
    clearError();
  };

  const send = (message, shown) => {
    clear();
    chat.send(message, shown);
  };

  const submit = (event) => {
    event.preventDefault();
    const text = typed.trim();
    typing.current = true;
    setTyped("");
    send({ text }, text);
  };

  /** An answered question disappears, and would take the keyboard's place with it. */
  const toBox = () => document.getElementById(id)?.focus();
  const asking = Boolean(steps.flow);
  const asked = useRef(asking);
  useEffect(() => {
    if (asked.current && !asking && document.activeElement === document.body) document.getElementById(id)?.focus();
    asked.current = asking;
  }, [asking, id]);

  const press = async (action, message) => {
    clear();
    typing.current = false;
    const onAsk = (spec) => chat.askFor(spec, { said: labelOf(t, action.labelCode || action.action), format: chosenFormat(message)?.toUpperCase() });
    try {
      const save = async (spec) => {
        const code = message.preview?.spec?.templateCode;
        await onSave(code ? labelOf(t, `HCM_REPORT_${code}_TITLE`) : t(RA.TITLE), spec);
        setDone(t(RA.CHAT_SAVED));
      };
      await runButton(action, specOfButton(action, message, context, locale, action.formats?.[0]), { onAsk, onSave: save, onOpenReport });
    } catch (problem) {
      setFailure(problem);
    }
  };

  const number = new Intl.NumberFormat(locale.replace("_", "-"));
  /** A large report is put to the user in the screen's own words and language. */
  const wordsOf = (line) =>
    line.preview?.advisory ? `${t(RA.CHAT_LARGE)} ${number.format(line.preview.estimate.rows)}. ${t(RA.CHAT_NARROW)}` : line.text;
  const questions = (last?.actions || []).filter(isQuestion);
  const offered = steps.flow || last === previewed ? { ...last, actions: onOpenPreview && !steps.flow ? [] : questions } : last;

  return (
    <>
      <div className="ra-thread" aria-live="polite">
        {intro}
        {lines.map((line) => (
          <React.Fragment key={line.id}>
            {line.role === "note" ? (
              <p className="ra-note">{t(line.text)}</p>
            ) : (
              <p className={line.role === "user" ? "ra-bubble ra-mine" : "ra-bubble"}>{wordsOf(line)}</p>
            )}
            {/* The newest preview can be opened again; older replies keep their words. */}
            {line === previewed && onOpenPreview && <Button variation="secondary" size="medium" label={t(RA.OPEN_PREVIEW)} onClick={onOpenPreview} />}
          </React.Fragment>
        ))}
        {!busy && last?.role === "assistant" && (
          <Actions
            key={last.id}
            message={offered}
            disabled={busy}
            userId={userId}
            onReply={(reply, shown) => {
              typing.current = true;
              toBox();
              send({ reply }, shown);
            }}
            onButton={press}
          />
        )}
        {!busy && steps.flow && !questions.length && (
          <ReportSteps
            // Each question is a new set of controls.
            key={last.id}
            client={client}
            context={context}
            steps={steps}
            takeFocus={() => !typing.current}
            onAnswer={() => {
              typing.current = false;
              clear();
            }}
            onGenerate={onGenerate}
            onSchedule={onSchedule}
          />
        )}
        {busy && <p role="status">{t(RA.LOADING)}</p>}
        <ErrorNote error={error} />
        <ErrorNote error={failure} />
        {done && <p role="status">{done}</p>}
        {children}
        <div ref={end} />
      </div>
      <form className="ra-composer" onSubmit={submit}>
        <TextInput id={id} name={id} placeholder={t(RA.ASK_PLACEHOLDER)} value={typed} onChange={(event) => setTyped(event.target.value)} />
        <Button variation="primary" size="medium" label={t(RA.SEND)} type="submit" isDisabled={busy || !typed.trim()} />
      </form>
    </>
  );
};

const actionProps = { disabled: PropTypes.bool.isRequired, userId: PropTypes.string.isRequired };

ChatForm.propTypes = { ...actionProps, action: PropTypes.object.isRequired, onSend: PropTypes.func.isRequired };
Actions.propTypes = {
  ...actionProps,
  message: PropTypes.object.isRequired,
  onReply: PropTypes.func.isRequired,
  onButton: PropTypes.func.isRequired,
};
ChatThread.propTypes = {
  id: PropTypes.string.isRequired,
  client: PropTypes.object.isRequired,
  chat: PropTypes.object.isRequired,
  lines: PropTypes.array,
  previewed: PropTypes.object,
  onOpenPreview: PropTypes.func,
  context: PropTypes.object.isRequired,
  locale: PropTypes.string.isRequired,
  userId: PropTypes.string.isRequired,
  intro: PropTypes.node,
  children: PropTypes.node,
  /** Creates a report, and gives what to ask next, if anything. */
  onGenerate: PropTypes.func.isRequired,
  onSchedule: PropTypes.func.isRequired,
  onSave: PropTypes.func.isRequired,
  onOpenReport: PropTypes.func.isRequired,
};

export default ChatThread;
