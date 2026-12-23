/**
 * Kalenda, the calendar's helper (design prototype Kalenda.tsx): one fixed button, same spot on every page.
 * It answers from the campaigns on this calendar (see kalenda.js), as a short sentence and a card of dated
 * rows; "Listen" reads the answer aloud, and a microphone takes the question by voice where the browser can.
 * A page that gives it no campaigns gets an honest "not connected yet" instead of an answer.
 * "Here" follows the page: a country, or every country.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@egovernments/digit-ui-components";
import { countryPath, ROUTES } from "../config/routes";
import { fromDay, monthName, parts, todayDay, weekdayName } from "../features/calendar-view/dates";
import { DiseaseIcon } from "../features/calendar-view/icons";
import { DISEASES, diseaseOf, roundWord, titleOf } from "../features/calendar-view/model";
import { useCalendarText } from "../features/calendar-view/text";
import { track, EVENTS } from "../telemetry";
import { answerQuestion, anyOf, readQuestion } from "./kalenda";
import "./assistant.css";

const greetingKey = (hour) => (hour < 12 ? "SHCC_KALENDA_MORNING" : hour < 17 ? "SHCC_KALENDA_AFTERNOON" : "SHCC_KALENDA_EVENING");
const REPLY_DELAY = 600;
const MAX_ROWS = 6;

const reducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const canSpeak = () => "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance === "function";
const speechRecognition = () => window.SpeechRecognition || window.webkitSpeechRecognition || null;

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

// The prototype's small icons (Material paths), where DIGIT has none; the buttons carry the names.
const PATH = {
  close: "M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z",
  reset: "M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z",
  mic: "M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5.3-3a5.3 5.3 0 0 1-10.6 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-1.7z",
  up: "M1 21h4V9H1v12zm22-11a2 2 0 0 0-2-2h-6.31l.95-4.57.03-.32a1.5 1.5 0 0 0-.44-1.06L14.17 1 7.59 7.59A1.98 1.98 0 0 0 7 9v10a2 2 0 0 0 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z",
  down: "M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05A1.97 1.97 0 0 0 1 12v2a2 2 0 0 0 2 2h6.31l-.95 4.57-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5a2 2 0 0 0-2-2zm4 0v12h4V3h-4z",
};
const Svg = ({ d, size = 20 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path fill="currentColor" d={d} />
  </svg>
);

/** The words Kalenda looks for, in the site's language. */
const useVocabulary = () => {
  const { t, locale } = useCalendarText();
  return useMemo(
    () => ({
      who: anyOf(t("SHCC_KALENDA_WORDS_WHO")),
      next: anyOf(t("SHCC_KALENDA_WORDS_NEXT")),
      today: anyOf(t("SHCC_KALENDA_WORDS_TODAY")),
      thisWeek: anyOf(t("SHCC_KALENDA_WORDS_THIS_WEEK")),
      thisMonth: anyOf(t("SHCC_KALENDA_WORDS_THIS_MONTH")),
      nextMonth: anyOf(t("SHCC_KALENDA_WORDS_NEXT_MONTH")),
      everywhere: anyOf(t("SHCC_KALENDA_WORDS_EVERYWHERE")),
      months: Array.from({ length: 12 }, (_, m) => [monthName(m, locale, "long"), monthName(m, locale, "short").replace(/\.$/, "")]),
      diseases: DISEASES.filter((d) => d.key !== diseaseOf("").key).map((d) => [d.key, [t(d.label), t(d.short)]]),
    }),
    [t, locale]
  );
};

const longDate = (n, locale) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(fromDay(n));
const dayMonth = (n, locale) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(fromDay(n));

/** One answer: the sentence, its card of dated rows, Listen, and thumbs up or down. */
const AnswerCard = ({ a, onOpen }) => {
  const { t, n, locale, orgLabel } = useCalendarText();
  const placeName = a.placeName;
  const text = (() => {
    const from = longDate(a.from, locale);
    const to = longDate(a.to, locale);
    if (a.mode === "next")
      return a.next
        ? t("SHCC_KALENDA_NEXT", { place: placeName, name: titleOf(a.next.c), date: longDate(a.next.s, locale) })
        : t("SHCC_KALENDA_NO_NEXT", { place: placeName });
    if (a.mode === "who") return n(a.orgs.length, "SHCC_KALENDA_WHO", { place: placeName });
    if (a.mode === "today") return a.count ? n(a.count, "SHCC_KALENDA_TODAY_N", { place: placeName }) : t("SHCC_KALENDA_TODAY_NONE", { place: placeName });
    if (!a.count) return t("SHCC_KALENDA_NONE", { place: placeName, from, to });
    return t("SHCC_KALENDA_SUM", {
      place: placeName,
      from,
      to,
      on: n(a.count, "SHCC_KALENDA_N_ON"),
      begin: n(a.begin, "SHCC_KALENDA_N_BEGIN"),
      end: n(a.end, "SHCC_KALENDA_N_END"),
    });
  })();

  // While reading aloud, the answer is highlighted and the word being spoken is marked.
  const [reading, setReading] = useState(false);
  const [word, setWord] = useState(null);
  useEffect(
    () => () => {
      if (reading) window.speechSynthesis.cancel();
    },
    [reading]
  );
  const speak = () => {
    window.speechSynthesis.cancel();
    if (reading) {
      setReading(false);
      setWord(null);
      return;
    }
    const u = new window.SpeechSynthesisUtterance(text);
    u.lang = locale;
    u.onboundary = (e) => {
      if (e.name && e.name !== "word") return;
      const len = e.charLength || (text.slice(e.charIndex).match(/^\S+/)?.[0].length ?? 0);
      setWord([e.charIndex, e.charIndex + len]);
    };
    u.onend = () => {
      setReading(false);
      setWord(null);
    };
    u.onerror = u.onend;
    setReading(true);
    window.speechSynthesis.speak(u);
  };

  const [vote, setVote] = useState("");
  const thanks = useRef(null);
  useEffect(() => {
    if (vote) thanks.current?.scrollIntoView?.({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
  }, [vote]);
  const rate = (v) => {
    const next = vote === v ? "" : v;
    setVote(next);
    if (next) track(EVENTS.KALENDA_FEEDBACK, { outcome: next === "up" ? "helpful" : "not_helpful" });
  };

  // Rows on the same day share one date cell.
  const days = [];
  a.rows.slice(0, MAX_ROWS).forEach((r) => {
    const last = days[days.length - 1];
    if (last && last.day === r.day) last.rows.push(r);
    else days.push({ day: r.day, rows: [r] });
  });
  const sub = ({ c, what }) =>
    what.kind === "round"
      ? t("SHCC_KALENDA_ROUND_UNTIL", { round: t(roundWord(c), { n: what.n }), date: dayMonth(what.until, locale) })
      : what.kind === "running"
        ? t("SHCC_KALENDA_RUNNING_UNTIL", { date: dayMonth(what.until, locale) })
        : t(what.kind === "last" ? "SHCC_KALENDA_LAST_DAY" : "SHCC_KALENDA_BEGINS");

  return (
    <div className="kal-answer">
      <p className={`kal-msg is-bot${reading ? " is-reading" : ""}`}>
        {word ? (
          <>
            {text.slice(0, word[0])}
            <mark className="kal-word">{text.slice(word[0], word[1])}</mark>
            {text.slice(word[1])}
          </>
        ) : (
          text
        )}
      </p>
      {days.length > 0 || a.orgs?.length ? (
        <div className="kal-card">
          <div className="kal-card-head">
            <strong>{placeName}</strong>
            <span>{a.orgs ? a.orgs.length : n(a.count, "SHCC_N_CAMPAIGNS")}</span>
          </div>
          {a.orgs ? (
            <ul className="kal-orgs">
              {a.orgs.slice(0, MAX_ROWS).map((o) => (
                <li key={o.key}>
                  <span>{orgLabel(o.key)}</span>
                  <span>{n(o.n, "SHCC_N_CAMPAIGNS")}</span>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="kal-days">
              {days.map((d) => (
                <li key={d.day}>
                  <span className="kal-date">
                    <strong>{dayMonth(d.day, locale)}</strong>
                    <span>{weekdayName(parts(d.day).wd, locale)}</span>
                  </span>
                  <ul>
                    {d.rows.map((r, i) => {
                      const dz = diseaseOf(r.c.disease);
                      return (
                        <li key={i}>
                          <span className="kal-ic" style={{ color: dz.colour, background: dz.tint }}>
                            <DiseaseIcon k={dz.key} size={14} />
                          </span>
                          <span>
                            <strong>{titleOf(r.c)}</strong>
                            <span>{sub(r)}</span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
            </ul>
          )}
          {a.count > 0 && (
            <div className="kal-all">
              <Button variation="secondary" size="small" icon="ChevronRight" label={n(a.count, "SHCC_KALENDA_SEE_ALL")} onClick={() => onOpen(a.place)} />
            </div>
          )}
        </div>
      ) : null}
      <div className="kal-tools">
        {canSpeak() ? (
          <Button
            variation="link"
            size="small"
            icon="RecordVoiceOver"
            label={t(reading ? "SHCC_KALENDA_STOP_READING" : "SHCC_KALENDA_LISTEN")}
            onClick={speak}
          />
        ) : (
          <span />
        )}
        <span className="kal-tools-end">
          {[
            ["up", "SHCC_KALENDA_HELPFUL", PATH.up],
            ["down", "SHCC_KALENDA_NOT_HELPFUL", PATH.down],
          ].map(([v, key, d]) => (
            <button
              key={v}
              type="button"
              className={`kal-tool${vote === v ? " is-on" : ""}`}
              aria-label={t(key)}
              title={t(key)}
              aria-pressed={vote === v}
              onClick={() => rate(v)}
            >
              <Svg d={d} size={18} />
            </button>
          ))}
        </span>
      </div>
      {vote && (
        <p ref={thanks} className="kal-msg is-bot" role="status">
          {t("SHCC_KALENDA_THANKS")}
        </p>
      )}
    </div>
  );
};

/**
 * place: the name of the country on screen, or null for every country.
 * here: that country's key, so "here" in a question means it.
 * campaigns / countries: what Kalenda answers from; without campaigns it says it is not connected yet.
 * notYetKey: the message key of that "not connected yet" answer; pages can point to their own way in.
 */
const Assistant = ({ place = null, here = null, campaigns = null, countries = [], notYetKey = "SHCC_KALENDA_NOT_YET" }) => {
  const { t, locale } = useCalendarText();
  const navigate = useNavigate();
  const vocab = useVocabulary();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState([]);
  const [typing, setTyping] = useState(false);
  const [hover, setHover] = useState(false);
  const [listening, setListening] = useState(false);
  const input = useRef(null);
  const opener = useRef(null);
  const log = useRef(null);
  const timer = useRef(null);
  const rec = useRef(null);
  const nid = useRef(1);

  const suggestions = place
    ? [t("SHCC_KALENDA_ASK_TODAY_IN", { place }), t("SHCC_KALENDA_ASK_NEXT_IN", { place }), t("SHCC_KALENDA_ASK_WHO_IN", { place })]
    : [t("SHCC_KALENDA_ASK_TODAY"), t("SHCC_KALENDA_ASK_POLIO"), t("SHCC_KALENDA_ASK_WHO")];
  const askLabel = place ? t("SHCC_KALENDA_PLACEHOLDER_PLACE", { place }) : t("SHCC_KALENDA_PLACEHOLDER");

  // When the page changes, say so in the chat, so the person knows what "here" now means.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setMessages((m) =>
      m.length ? [...m, { id: nid.current++, from: "bot", text: place ? t("SHCC_KALENDA_NOW_PLACE", { place }) : t("SHCC_KALENDA_NOW_ALL") }] : m
    );
  }, [place, t]);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      rec.current?.stop();
    },
    []
  );

  const reply = (q) => {
    if (!campaigns) return { text: t(notYetKey) };
    const plan = readQuestion(q, { here, today: todayDay(), countries, vocab });
    const placeName = plan.place ? countries.find((c) => c.key === plan.place)?.name || plan.place : t("SHCC_KALENDA_EVERYWHERE");
    return { answer: { ...answerQuestion(plan, campaigns), placeName } };
  };

  const send = (text) => {
    const q = text.trim();
    if (!q || typing) return;
    setMessages((m) => [...m, { id: nid.current++, from: "me", text: q }]);
    setQuestion("");
    setTyping(true);
    const answer = reply(q);
    timer.current = setTimeout(() => {
      setTyping(false);
      setMessages((m) => [...m, { id: nid.current++, from: "bot", ...answer }]);
    }, REPLY_DELAY);
  };
  const ask = (e) => {
    e?.preventDefault();
    send(question);
  };
  const close = () => {
    rec.current?.stop();
    setOpen(false);
  };
  const reset = () => {
    clearTimeout(timer.current);
    if (canSpeak()) window.speechSynthesis.cancel();
    setMessages([]);
    setQuestion("");
    setTyping(false);
    input.current?.focus();
  };
  const openCalendar = (key) => {
    setOpen(false);
    navigate(key ? countryPath(key) : ROUTES.ALL);
  };

  // Asking by voice, in browsers that can listen (the Web Speech API).
  const Recognition = speechRecognition();
  const mic = () => {
    if (listening) {
      rec.current?.stop();
      return;
    }
    const r = new Recognition();
    r.lang = locale;
    r.interimResults = true;
    r.onresult = (e) => setQuestion(Array.from(e.results).map((x) => x[0].transcript).join(" "));
    r.onend = () => {
      setListening(false);
      input.current?.focus();
    };
    r.onerror = () => setListening(false);
    rec.current = r;
    setListening(true);
    r.start();
  };

  // After an answer, the last question shows at the top, with its answer under it.
  useEffect(() => {
    const el = log.current;
    if (!el) return;
    const mine = el.querySelectorAll(".kal-msg.is-me");
    const last = mine[mine.length - 1];
    el.scrollTo?.({ top: last && !typing ? Math.max(0, last.offsetTop - el.offsetTop - 12) : el.scrollHeight });
  }, [messages, typing]);

  // Focus goes into the chat when it opens, and back to "Ask Kalenda" when it closes.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) input.current?.focus();
    else if (wasOpen.current) opener.current?.focus();
    wasOpen.current = open;
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const last = messages[messages.length - 1];
  return (
    <div className="kal">
      {open && (
        <form id="kal-ask" className="kal-ask" onSubmit={ask} role="dialog" aria-labelledby="kal-ask-h">
          <div className="kal-ask-head">
            <Buddy size={40} waving={messages.length === 0} />
            <div className="kal-who">
              <h2 id="kal-ask-h">{t("SHCC_KALENDA")}</h2>
              <span className="kal-ask-role">{t("SHCC_KALENDA_ROLE")}</span>
            </div>
            <button type="button" className="kal-icon" onClick={reset} aria-label={t("SHCC_KALENDA_RESET")} title={t("SHCC_KALENDA_RESET")}>
              <Svg d={PATH.reset} />
            </button>
            <button type="button" className="kal-icon" onClick={close} aria-label={t("SHCC_CLOSE")} title={t("SHCC_CLOSE")}>
              <Svg d={PATH.close} />
            </button>
          </div>
          <div className="kal-chat" ref={log} aria-live="polite">
            <p className="kal-msg is-bot">
              {t(greetingKey(new Date().getHours()))} {place ? t("SHCC_KALENDA_HELLO_PLACE", { place }) : t("SHCC_KALENDA_HELLO")}
            </p>
            {messages.map((m) =>
              m.answer ? (
                <AnswerCard key={m.id} a={m.answer} onOpen={openCalendar} />
              ) : (
                <p key={m.id} className={`kal-msg ${m.from === "me" ? "is-me" : "is-bot"}`}>
                  {m.text}
                </p>
              )
            )}
            {typing && (
              <p className="kal-msg is-bot kal-typing">
                <span className="kal-sr">{t("SHCC_KALENDA_TYPING")}</span>
                <i aria-hidden="true" />
                <i aria-hidden="true" />
                <i aria-hidden="true" />
              </p>
            )}
            {!typing && (!last || last.from === "bot") && (
              <div className="kal-suggest" role="group" aria-label={t("SHCC_KALENDA_TRY")}>
                {suggestions.map((s) => (
                  <button key={s} type="button" onClick={() => send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="kal-ask-row">
            <div className="kal-field">
              <label htmlFor="kal-ask-in" className="kal-sr">
                {askLabel}
              </label>
              <input
                id="kal-ask-in"
                ref={input}
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={listening ? t("SHCC_KALENDA_LISTENING") : askLabel}
                autoComplete="off"
              />
              {Recognition && (
                <button
                  type="button"
                  className={`kal-mic${listening ? " is-on" : ""}`}
                  onClick={mic}
                  aria-label={t(listening ? "SHCC_KALENDA_MIC_OFF" : "SHCC_KALENDA_MIC")}
                  title={t(listening ? "SHCC_KALENDA_MIC_OFF" : "SHCC_KALENDA_MIC")}
                  aria-pressed={listening}
                >
                  <Svg d={PATH.mic} />
                </button>
              )}
            </div>
            <Button
              submit
              variation="primary"
              size="medium"
              icon="ArrowForward"
              label=""
              ariaLabel={t("SHCC_KALENDA_SEND")}
              title={t("SHCC_KALENDA_SEND")}
              onClick={() => {}}
            />
          </div>
        </form>
      )}
      <button
        ref={opener}
        type="button"
        className="kal-open"
        hidden={open}
        aria-expanded={open}
        aria-controls="kal-ask"
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
        onClick={() => setOpen(true)}
      >
        <Buddy size={44} waving={hover} />
        <span>{t("SHCC_KALENDA_OPEN")}</span>
      </button>
    </div>
  );
};

export default Assistant;
