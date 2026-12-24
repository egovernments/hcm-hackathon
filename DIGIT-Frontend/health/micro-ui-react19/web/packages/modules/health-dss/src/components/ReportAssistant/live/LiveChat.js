import React, { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, TextInput } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import { chosenFormat, formReply, isComplete, specOfButton, SUPPORTED_BUTTONS } from "../../../services/reportAssistant/chat";
import { FORMATS } from "../../../services/reportAssistant/files";
import { labelOf } from "../../../services/reportAssistant/reportSpec";
import Choices from "../Choices";
import ChatWorkspace from "./ChatWorkspace";
import ErrorNote from "./ErrorNote";
import PreviewPopup from "./PreviewPopup";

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
        onSend(formReply(action, values, userId), t(RA.SEND));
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
  // The button that was pressed and still needs a file type.
  const [asking, setAsking] = useState(null);
  const question = useRef(null);
  useEffect(() => {
    question.current?.scrollIntoView({ block: "nearest" });
  }, [asking]);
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
        onClick={() => (action.formats?.length ? setAsking(action) : onButton(action, message))}
      />
    );
  });
  return (
    <>
      {buttons}
      {asking && (
        <div className="ra-turn" ref={question}>
          <p className="ra-bubble">{t(RA.CHOOSE_FORMAT)}</p>
          <Choices
            label={t(RA.FILE_TYPE)}
            options={asking.formats.map((format) => ({ value: format, label: FORMATS[format.toLowerCase()] || format }))}
            disabled={disabled}
            onChoose={([{ value }]) => {
              setAsking(null);
              onButton(asking, message, value);
            }}
          />
        </div>
      )}
    </>
  );
};

/**
 * The chat window on the report service's conversation API. The report choices stay on offer,
 * so there is still a way to a report when the assistant is unavailable.
 */
const LiveChat = ({ client, chat, choices, context, locale, userId, onPick, onGenerate, onSchedule, onAlert, onSave, onOpenReport, onClose }) => {
  const { t } = useTranslation();
  const { lines, suggestions, busy, error, open, send } = chat;
  const [typed, setTyped] = useState("");
  const [done, setDone] = useState("");
  const [failure, setFailure] = useState(null);
  const end = useRef(null);
  const last = lines[lines.length - 1];

  useEffect(() => {
    open();
    // Once for each time the window opens; the hook keeps one session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    end.current.scrollIntoView({ block: "nearest" });
  }, [lines, busy, error, done]);

  const submit = (event) => {
    event.preventDefault();
    const text = typed.trim();
    setTyped("");
    send({ text }, text);
  };

  const press = async (action, message, format) => {
    setFailure(null);
    try {
      if (action.action === "GENERATE_REPORT") {
        // The button of a large report reads "create the full file anyway": pressing it is the acknowledgement.
        await onGenerate(specOfButton(action, message, context, locale, format), Boolean(message.preview?.advisory));
        // Out of the way of the report it made; the thread is kept for the next opening.
        onClose();
      }
      if (action.action === "OPEN_REPORT") await onOpenReport(action.ref);
      if (action.action === "SAVE_TEMPLATE") {
        const code = message.preview?.spec?.templateCode;
        await onSave(code ? labelOf(t, code) : t(RA.TITLE), specOfButton(action, message, context, locale, format));
        setDone(t(RA.CHAT_SAVED));
      }
    } catch (problem) {
      setFailure(problem);
    }
  };

  const offerReports = !lines.length || Boolean(error);
  // The newest preview stays on show while a change to it is being asked for.
  const answered = [...lines].reverse().find((line) => line.role !== "user");
  // A preview opens the report window when it names the template it is made from.
  const previewed = answered?.preview?.spec?.templateCode ? answered : null;
  const showPreview = previewed && previewed.id !== chat.closedPreview;
  const reportName = (preview) => choices.find(({ code }) => code === preview.spec?.templateCode)?.name || t(RA.PREVIEW);
  const number = new Intl.NumberFormat(locale.replace("_", "-"));
  /** A large report is put to the user in the screen's own words and language. */
  const wordsOf = (line) =>
    line.preview?.advisory ? `${t(RA.CHAT_LARGE)} ${number.format(line.preview.estimate.rows)}. ${t(RA.CHAT_NARROW)}` : line.text;

  const composer = (id) => (
    <form className="ra-composer" onSubmit={submit}>
      <TextInput id={id} name={id} placeholder={t(RA.ASK_PLACEHOLDER)} value={typed} onChange={(event) => setTyped(event.target.value)} />
      <Button variation="primary" size="medium" label={t(RA.SEND)} type="submit" isDisabled={busy || !typed.trim()} />
    </form>
  );

  return (
    <div className="ra-hello ra-chat-live" role="dialog" aria-label={t(RA.TITLE)}>
      <header>
        <h2>{t(RA.TITLE)}</h2>
        <button type="button" className="ra-close" aria-label={t(RA.CLOSE)} onClick={onClose}>
          ✕
        </button>
      </header>
      <div className="ra-thread" aria-live="polite">
        <p className="ra-bubble">{t(RA.HI)}</p>
        {!lines.length && suggestions.length > 0 && (
          <Choices
            label={t(RA.CHOOSE_QUESTION)}
            options={suggestions.map(({ code, text }) => ({ value: code, label: text }))}
            disabled={busy}
            onChoose={([{ label }]) => send({ text: label }, label)}
          />
        )}
        {lines.map((line) => (
          <React.Fragment key={line.id}>
            <p className={line.role === "user" ? "ra-bubble ra-mine" : "ra-bubble"}>{wordsOf(line)}</p>
            {/* The newest preview can be opened again; older replies keep their words. */}
            {line === previewed && (
              <Button variation="secondary" size="medium" label={t(RA.OPEN_PREVIEW)} onClick={() => chat.setClosedPreview("")} />
            )}
          </React.Fragment>
        ))}
        {!busy && last?.role === "assistant" && last !== previewed && (
          <Actions key={last.id} message={last} disabled={busy} userId={userId} onReply={(reply, shown) => send({ reply }, shown)} onButton={press} />
        )}
        {busy && <p role="status">{t(RA.LOADING)}</p>}
        <ErrorNote error={error} />
        <ErrorNote error={failure} />
        {done && <p role="status">{done}</p>}
        {offerReports && (
          <>
            <p className="ra-bubble">{t(RA.WHICH_REPORT)}</p>
            <Choices
              label={t(RA.CHOOSE_REPORT)}
              options={choices.map(({ code, name }) => ({ value: code, label: name }))}
              onChoose={([{ value }]) => onPick(choices.find(({ code }) => code === value))}
            />
          </>
        )}
        <div ref={end} />
      </div>
      {composer("chat-message")}
      {showPreview && (
        <PreviewPopup title={reportName(previewed.preview)} subtitle={context.campaignName} onClose={() => chat.setClosedPreview(previewed.id)}>
          <ChatWorkspace
            // A new preview starts the pane afresh.
            key={previewed.id}
            client={client}
            context={context}
            locale={locale}
            preview={previewed.preview}
            format={chosenFormat(previewed)}
            name={reportName(previewed.preview)}
            disabled={busy}
            onSend={send}
            onCreate={async (spec, acknowledged) => {
              await onGenerate(spec, acknowledged);
              onClose();
            }}
            onSchedule={async (spec, form) => {
              await onSchedule(spec, form);
              onClose();
            }}
            onAlert={onAlert}
            thread={
              <>
                <div className="ra-thread" aria-live="polite">
                  {lines.map((line) => (
                    <p key={line.id} className={line.role === "user" ? "ra-bubble ra-mine" : "ra-bubble"}>
                      {wordsOf(line)}
                    </p>
                  ))}
                  {/* The buttons of a preview are those of the pane beside; only its questions are asked here. */}
                  <Actions
                    key={previewed.id}
                    message={{ ...previewed, actions: (previewed.actions || []).filter(({ kind }) => kind === "form" || kind === "choice") }}
                    disabled={busy}
                    userId={userId}
                    onReply={(reply, shown) => send({ reply }, shown)}
                    onButton={press}
                  />
                  {busy && <p role="status">{t(RA.LOADING)}</p>}
                  <ErrorNote error={error} />
                </div>
                {composer("preview-message")}
              </>
            }
          />
        </PreviewPopup>
      )}
    </div>
  );
};

const actionProps = { disabled: PropTypes.bool.isRequired, userId: PropTypes.string.isRequired };

ChatForm.propTypes = { ...actionProps, action: PropTypes.object.isRequired, onSend: PropTypes.func.isRequired };
Actions.propTypes = { ...actionProps, message: PropTypes.object.isRequired, onReply: PropTypes.func.isRequired, onButton: PropTypes.func.isRequired };
LiveChat.propTypes = {
  client: PropTypes.object.isRequired,
  chat: PropTypes.object.isRequired,
  choices: PropTypes.arrayOf(PropTypes.shape({ code: PropTypes.string, name: PropTypes.string })).isRequired,
  context: PropTypes.object.isRequired,
  locale: PropTypes.string.isRequired,
  userId: PropTypes.string.isRequired,
  onPick: PropTypes.func.isRequired,
  onGenerate: PropTypes.func.isRequired,
  onSchedule: PropTypes.func.isRequired,
  onAlert: PropTypes.func.isRequired,
  onSave: PropTypes.func.isRequired,
  onOpenReport: PropTypes.func.isRequired,
  onClose: PropTypes.func.isRequired,
};

export default LiveChat;
