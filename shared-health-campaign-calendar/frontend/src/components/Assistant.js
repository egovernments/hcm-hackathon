/**
 * Kalenda, the calendar's helper (design prototype "#/view"): one fixed button, same spot on every page.
 * No assistant is connected yet, so a question gets an honest "not connected yet" instead of an answer.
 * What it suggests, and what "here" means, follow the page: a country, or every country.
 */
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, TextInput } from "@egovernments/digit-ui-components";
import "./assistant.css";

const greetingKey = (hour) => (hour < 12 ? "SHCC_KALENDA_MORNING" : hour < 17 ? "SHCC_KALENDA_AFTERNOON" : "SHCC_KALENDA_EVENING");
const REPLY_DELAY = 900;

/** A friendly helper face: blinks, looks at the pointer, waves. Decorative: the buttons around it carry the names. */
export const Buddy = ({ size = 56, waving = false }) => {
  const svg = useRef(null);
  const eyes = useRef(null);
  useEffect(() => {
    let raf = 0;
    const move = (e) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = svg.current?.getBoundingClientRect();
        if (!r || !eyes.current) return;
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height * 0.45);
        const d = Math.hypot(dx, dy) || 1;
        const k = Math.min(1, d / 200) * 1.8;
        eyes.current.setAttribute("transform", `translate(${((dx / d) * k).toFixed(2)} ${((dy / d) * k).toFixed(2)})`);
      });
    };
    window.addEventListener("pointermove", move);
    return () => {
      window.removeEventListener("pointermove", move);
      cancelAnimationFrame(raf);
    };
  }, []);
  return (
    <svg ref={svg} className={`kal-bud${waving ? " is-waving" : ""}`} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <circle cx="32" cy="32" r="32" fill="#fbeee8" />
      <clipPath id="kal-bud-clip">
        <circle cx="32" cy="32" r="32" />
      </clipPath>
      <g clipPath="url(#kal-bud-clip)">
        <path d="M8 66c2-13 12-19 24-19s22 6 24 19z" fill="#0b4b66" />
        <path d="M27 47l5 6 5-6" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
        <rect x="28" y="38" width="8" height="9" rx="3" fill="#8d5524" />
        <circle cx="32" cy="28" r="13" fill="#a86b3c" />
        <path d="M18.6 28c-.6-10 5.6-16.4 13.4-16.4S46 18 45.4 28c-2.2-5.6-6.6-8.6-13.4-8.6S20.8 22.4 18.6 28z" fill="#2b1b12" />
        <circle cx="25" cy="33" r="2.2" fill="#e58b6b" opacity=".55" />
        <circle cx="39" cy="33" r="2.2" fill="#e58b6b" opacity=".55" />
        <g ref={eyes}>
          <g className="kal-bud-blink">
            <circle cx="27" cy="28.5" r="1.9" fill="#1d1d1d" />
            <circle cx="37" cy="28.5" r="1.9" fill="#1d1d1d" />
          </g>
        </g>
        <path d="M27.5 34c2.4 2.4 6.6 2.4 9 0" fill="none" stroke="#3a1f10" strokeWidth="1.6" strokeLinecap="round" />
      </g>
      <g className="kal-bud-hand">
        <path d="M50 52l5-11" stroke="#0b4b66" strokeWidth="4" strokeLinecap="round" />
        <circle cx="55.5" cy="39" r="3.6" fill="#a86b3c" />
      </g>
    </svg>
  );
};

/**
 * place: the name of the country on screen, or null for every country.
 * notYetKey: the message key of the "not connected yet" answer; pages can point to their own way in.
 */
const Assistant = ({ place = null, notYetKey = "SHCC_KALENDA_NOT_YET" }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState([]);
  const [typing, setTyping] = useState(false);
  const [hover, setHover] = useState(false);
  const input = useRef(null);
  const opener = useRef(null);
  const log = useRef(null);
  const timer = useRef(null);

  const suggestions = place
    ? [t("SHCC_KALENDA_ASK_TODAY_IN", { place }), t("SHCC_KALENDA_ASK_NEXT_IN", { place }), t("SHCC_KALENDA_ASK_WHO_IN", { place })]
    : [t("SHCC_KALENDA_ASK_TODAY"), t("SHCC_KALENDA_ASK_POLIO"), t("SHCC_KALENDA_ASK_WHO")];

  // When the page changes, say so in the chat, so the person knows what "here" now means.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setMessages((m) =>
      m.length ? [...m, { from: "bot", text: place ? t("SHCC_KALENDA_NOW_PLACE", { place }) : t("SHCC_KALENDA_NOW_ALL") }] : m
    );
  }, [place, t]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const send = (text) => {
    const q = text.trim();
    if (!q || typing) return;
    setMessages((m) => [...m, { from: "me", text: q }]);
    setQuestion("");
    setTyping(true);
    timer.current = setTimeout(() => {
      setTyping(false);
      setMessages((m) => [...m, { from: "bot", text: t(notYetKey) }]);
    }, REPLY_DELAY);
  };
  const ask = (e) => {
    e?.preventDefault();
    send(question);
  };
  const close = () => {
    setOpen(false);
    opener.current?.focus();
  };

  useEffect(() => {
    log.current?.scrollTo?.({ top: log.current.scrollHeight });
  }, [messages, typing]);
  useEffect(() => {
    if (!open) return undefined;
    input.current?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const last = messages[messages.length - 1];
  return (
    <div className="kal">
      {open && (
        <form id="kal-ask" className="kal-ask" onSubmit={ask} role="dialog" aria-labelledby="kal-ask-h">
          <div className="kal-ask-head">
            <Buddy size={40} waving={messages.length === 0} />
            <div>
              <h2 id="kal-ask-h">{t("SHCC_KALENDA")}</h2>
              <span className="kal-ask-role">{t("SHCC_KALENDA_ROLE")}</span>
            </div>
            <Button className="kal-ask-close" variation="teritiary" size="medium" icon="Close" label="" ariaLabel={t("SHCC_CLOSE")} onClick={close} />
          </div>
          <div className="kal-chat" ref={log} aria-live="polite">
            <p className="kal-msg is-bot">
              {t(greetingKey(new Date().getHours()))} {place ? t("SHCC_KALENDA_HELLO_PLACE", { place }) : t("SHCC_KALENDA_HELLO")}
            </p>
            {messages.map((m, i) => (
              <p key={i} className={`kal-msg ${m.from === "me" ? "is-me" : "is-bot"}`}>
                {m.text}
              </p>
            ))}
            {typing && (
              <p className="kal-msg is-bot kal-typing">
                <span className="kal-sr">{t("SHCC_KALENDA_TYPING")}</span>
                <i aria-hidden="true" />
                <i aria-hidden="true" />
                <i aria-hidden="true" />
              </p>
            )}
            {!typing && (!last || last.from === "bot") && (
              <div className="kal-suggest" aria-label={t("SHCC_KALENDA_TRY")}>
                {suggestions.map((s) => (
                  <Button key={s} variation="secondary" size="small" label={s} onClick={() => send(s)} />
                ))}
              </div>
            )}
          </div>
          <div className="kal-ask-row">
            <TextInput
              id="kal-ask-in"
              name="kal-ask-in"
              inputRef={input}
              ariaLabel={t("SHCC_KALENDA_QUESTION")}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={place ? t("SHCC_KALENDA_PLACEHOLDER_PLACE", { place }) : t("SHCC_KALENDA_PLACEHOLDER")}
            />
            <Button className="kal-ask-btn" submit variation="primary" size="medium" label={t("SHCC_KALENDA_SEND")} onClick={() => {}} />
          </div>
        </form>
      )}
      <button
        ref={opener}
        type="button"
        className="kal-open"
        aria-expanded={open}
        aria-controls="kal-ask"
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <Buddy size={44} waving={hover} />
        <span>{t("SHCC_KALENDA_OPEN")}</span>
      </button>
    </div>
  );
};

export default Assistant;
