import React, { useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Add } from "@egovernments/digit-ui-svg-components";
import { RA } from "../../../configs/reportAssistant/keys";
import useReturnFocus from "../../../hooks/reportAssistant/useReturnFocus";
import { chosenFormat, lastPreview, specOfButton } from "../../../services/reportAssistant/chat";
import { openingLines } from "../../../services/reportAssistant/opening";
import { FINDINGS, historyKey, loadShown, noteShown, notLast } from "../../../services/reportAssistant/shown";
import { clampSize, LARGE, loadSize, saveSize } from "../../../services/reportAssistant/windowSize";
import Choices from "../Choices";
import ChatThread from "./ChatThread";
import ChatWorkspace from "./ChatWorkspace";
import Opening from "./Opening";
import PreviewPopup from "./PreviewPopup";
import ResizeHandle from "./ResizeHandle";

/**
 * The chat window on the report service's conversation API. The report choices stay on offer,
 * so there is still a way to a report when the assistant is unavailable.
 */
const LiveChat = ({
  client,
  greeting,
  hiddenInsights,
  chat,
  choices,
  context,
  locale,
  userId,
  onPick,
  onGenerate,
  onSchedule,
  onAlert,
  onSave,
  onOpenReport,
  onClose,
}) => {
  const { t } = useTranslation();
  const panel = useRef(null);
  const { lines, suggestions, opening, passed, busy, error, open } = chat;
  // Under an older thread, the greeting stands at the end until something new is said.
  const [before] = useState(lines.length);
  const greetingLast = before > 0 && lines.length === before;
  // A new chat tells one finding at a time, after what the closed button had to say.
  const names = Object.fromEntries(choices.map(({ code, name }) => [code, name]));
  const findingsKey = historyKey(userId, context.contextId, FINDINGS);
  // The finding told last time comes last. Read once for each new chat, so that nothing moves while it is open.
  const told = useMemo(
    () => opening && { ...opening, cards: notLast(opening.cards, loadShown(findingsKey), ({ id }) => id) },
    [opening, findingsKey],
  );
  const waiting = told && !lines.length && !greeting ? openingLines(told, names, hiddenInsights, t).filter(({ key }) => !passed.includes(key)) : [];
  const [finding] = waiting;
  const findingId = told?.cards.find(({ id }) => id === finding?.key)?.id;
  useEffect(() => {
    if (findingId) noteShown(findingsKey, [findingId]);
  }, [findingId, findingsKey]);
  const send = (message, shown) => chat.send(message, shown, finding?.text);
  const toBox = () => document.getElementById("chat-message")?.focus();
  // None while the window has its normal size.
  const [size, setSize] = useState(loadSize);
  const resize = (wanted) => {
    const next = wanted && clampSize(wanted, { width: window.innerWidth, height: window.innerHeight });
    setSize(next);
    saveSize(next);
  };
  const sizeLabel = t(size ? RA.RESTORE_SIZE : RA.EXPAND);

  // The newest report stays on show while it is talked about, also after a reply without one.
  const previewed = lastPreview(lines);
  const showPreview = previewed && previewed.id !== chat.closedPreview;

  useReturnFocus();
  useEffect(() => {
    open();
    if (!showPreview) panel.current.focus();
    // Once for each time the window opens; the hook keeps one session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reportName = (preview) => choices.find(({ code }) => code === preview.spec?.templateCode)?.name || t(RA.PREVIEW);
  /** A report made beside the thread is told in the thread too. */
  const thenTell =
    (action, done) =>
    async (...args) => {
      chat.steps.made("", t(done), await action(...args));
    };
  const pick = (wanted) => onPick(choices.find(({ code }) => code === wanted));
  const thread = { client, chat: { ...chat, send }, previewed, context, locale, userId, onGenerate, onSchedule, onSave, onOpenReport };

  return (
    <div
      className="ra-hello ra-chat-live"
      role="dialog"
      ref={panel}
      tabIndex={-1}
      aria-label={t(RA.TITLE)}
      style={size || undefined}
      // React passes on the keys of an open report window too, which closes by itself.
      onKeyDown={(event) => event.key === "Escape" && !showPreview && onClose()}
    >
      <ResizeHandle onSize={resize} />
      <header>
        <h2>{t(RA.TITLE)}</h2>
        <button
          type="button"
          className="ra-close"
          aria-label={t(RA.NEW_CHAT)}
          title={t(RA.NEW_CHAT)}
          disabled={busy || !lines.length}
          onClick={() => {
            chat.restart();
            // The button turns itself off, which would lose the keyboard's place.
            toBox();
          }}
        >
          <Add width="1.25rem" height="1.25rem" fill="currentColor" />
        </button>
        <button type="button" className="ra-close" aria-label={sizeLabel} title={sizeLabel} onClick={() => resize(size ? null : LARGE)}>
          <span aria-hidden="true">{size ? "⤡" : "⤢"}</span>
        </button>
        <button type="button" className="ra-close" aria-label={t(RA.CLOSE)} onClick={onClose}>
          ✕
        </button>
      </header>
      {showPreview ? (
        <PreviewPopup title={reportName(previewed.preview)} subtitle={context.campaignName} onClose={() => chat.setClosedPreview(previewed.id)}>
          <ChatWorkspace
            id={previewed.id}
            client={client}
            context={context}
            locale={locale}
            preview={previewed.preview}
            format={chosenFormat(previewed)}
            name={reportName(previewed.preview)}
            disabled={busy}
            onSend={send}
            onCreate={thenTell(onGenerate, RA.STEPS_CREATED)}
            onSchedule={thenTell(onSchedule, RA.STEPS_SCHEDULED)}
            onAlert={onAlert}
            thread={<ChatThread id="preview-message" {...thread} />}
          />
        </PreviewPopup>
      ) : (
        <ChatThread
          id="chat-message"
          {...thread}
          onOpenPreview={() => chat.setClosedPreview("")}
          intro={
            <>
              <p className="ra-bubble">{t(chat.restarted ? RA.NEW_CHAT_STARTED : RA.HI)}</p>
              {!greetingLast && greeting}
              {(finding || chat.told) && (
                <Opening
                  line={finding || { text: chat.told }}
                  onAsk={(question) => {
                    toBox();
                    send({ text: question }, question);
                  }}
                  onReport={(action) =>
                    chat.askFor(specOfButton(action, {}, context, locale, context.formats[0]), { said: t(RA.CREATE_REPORT), under: finding.text })
                  }
                  onOpen={pick}
                  onNext={
                    waiting.length > 1
                      ? () => {
                          // The button is gone with the last one, and would take the keyboard's place with it.
                          if (waiting.length === 2) toBox();
                          chat.pass(finding.key);
                        }
                      : undefined
                  }
                />
              )}
              {!lines.length && suggestions.length > 0 && (
                <Choices
                  label={t(RA.CHOOSE_QUESTION)}
                  options={suggestions.map(({ code, text }) => ({ value: code, label: text }))}
                  disabled={busy}
                  onChoose={([{ label }]) => {
                    toBox();
                    send({ text: label }, label);
                  }}
                />
              )}
            </>
          }
        >
          {greetingLast && greeting}
          {(!lines.length || error) && (
            <>
              <p className="ra-bubble">{t(RA.WHICH_REPORT)}</p>
              <Choices
                label={t(RA.CHOOSE_REPORT)}
                options={choices.map(({ code, name }) => ({ value: code, label: name }))}
                onChoose={([{ value }]) => pick(value)}
              />
            </>
          )}
        </ChatThread>
      )}
    </div>
  );
};

LiveChat.propTypes = {
  client: PropTypes.object.isRequired,
  greeting: PropTypes.node,
  /** The findings not to tell: dismissed on the page, or told by the greeting. */
  hiddenInsights: PropTypes.arrayOf(PropTypes.string).isRequired,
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
