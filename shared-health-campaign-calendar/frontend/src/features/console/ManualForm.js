/**
 * "Add details manually": the DIGIT Stepper over four short screens: when the campaign goes live, its disease and
 * type (cards), how long it runs (which gives the end date), then a few more details (where, stage, name, events).
 * "Your Campaign Summary" sits beside them from the second screen on. Publish first asks the calendar for overlaps
 * (_check, which saves nothing): when there are any, the partner sees them and decides. Then the campaign is added
 * (addToCalendar) and they land on My Campaigns.
 * `guest`: not signed in yet. The first three screens come first, then signing in; the answers are kept in this tab
 * (draftStore) and the last screen opens after sign-in.
 */
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Stepper, TextInput } from "@egovernments/digit-ui-components";
import { ROUTES } from "../../config/routes";
import { calendarApi } from "../../services/calendarApi";
import { track, EVENTS } from "../../telemetry";
import { fmtRange, isoOf, toDay } from "../calendar-view/dates";
import { DiseaseIcon } from "../calendar-view/icons";
import { diseaseForCode, diseaseOf } from "../calendar-view/model";
import { useToday } from "../calendar-view/useToday";
import {
  MAX_NAME,
  checkStep,
  daysBetween,
  deepest,
  diseaseGroupOf,
  diseaseGroups,
  emptyDraft,
  endAfter,
  endsTooEarly,
  hasStarted,
  LENGTHS,
  lengthOf,
  nameOf,
  ownEvent,
  pickDisease,
  pickedCount,
  pickEnd,
  pickLength,
  pickRunning,
  pickStart,
  presetEvents,
  stageNow,
  startLimits,
  STEPS,
  toDetails,
  typeOf,
  typesFor,
} from "./addCampaign";
import AddLayout, {
  ErrMsg,
  ErrorToast,
  Field,
  focusFirstError,
} from "./AddLayout";
import { AddIcon } from "./addIcons";
import AreaPicker, { useLevelOne } from "./AreaPicker";
import { BEFORE_SIGN_IN, clearDraft, loadDraft, saveDraft } from "./draftStore";
import { findFreeDates, moveTo } from "./freeDates";
import OverlapPopup from "./OverlapPopup";
import { authed } from "./session";
import { MINE_KEY, useAreaCountries, useConsoleText } from "./useConsole";

const STEP_COPY = {
  start: [
    "SHCC_AC_STEP_START",
    "SHCC_AC_TITLE_GO_LIVE",
    "SHCC_AC_LEAD_GO_LIVE",
  ],
  type: ["SHCC_AC_STEP_TYPE", "SHCC_AC_TITLE_TYPE", "SHCC_AC_LEAD_TYPE"],
  length: [
    "SHCC_AC_STEP_LENGTH",
    "SHCC_AC_TITLE_LENGTH",
    "SHCC_AC_LEAD_LENGTH",
  ],
  more: ["SHCC_AC_STEP_MORE", "SHCC_AC_TITLE_MORE", "SHCC_AC_LEAD_MORE"],
};
const STAGES = [
  [
    "PLANNED",
    "SHCC_AC_STAGE_PLANNED",
    "SHCC_AC_STAGE_PLANNED_HINT",
    "schedule",
  ],
  [
    "CONFIRMED",
    "SHCC_AC_STAGE_CONFIRMED",
    "SHCC_AC_STAGE_CONFIRMED_HINT",
    "checkCircle",
  ],
  [
    "ONGOING",
    "SHCC_AC_STAGE_ONGOING",
    "SHCC_AC_STAGE_ONGOING_HINT",
    "playCircle",
  ],
];
const STAGE_SUB = {
  ONGOING: "SHCC_AC_SUM_ONGOING",
  CONFIRMED: "SHCC_AC_SUM_CONFIRMED",
  PLANNED: "SHCC_AC_SUM_PLANNED",
};
const STAGE_ICON = {
  ONGOING: "playCircle",
  CONFIRMED: "checkCircle",
  PLANNED: "schedule",
};

/** One answer from a few, as cards: radio buttons, so arrow keys and screen readers work as usual. */
const Cards = ({ id, legend, hidden, options, value, onPick, error, kind }) => (
  <fieldset
    className={`ac-cards is-${kind}`}
    id={`ac-${id}-wrap`}
    aria-describedby={error ? `ac-${id}-error` : undefined}
  >
    <legend className={hidden ? "ma-sr" : "ac-label"}>{legend}</legend>
    {error && <ErrMsg id={`ac-${id}-error`} error={error} />}
    <div className="ac-cards-in">
      {options.map((o) => (
        <label
          key={o.code}
          className={`ac-pick${value === o.code ? " is-on" : ""}${o.off ? " is-off" : ""}`}
          style={o.style}
        >
          <input
            type="radio"
            name={`ac-${id}`}
            checked={value === o.code}
            disabled={o.off}
            onChange={() => onPick(o.code)}
          />
          {o.icon && (
            <span className="ac-pick-ic" aria-hidden="true">
              {o.icon}
            </span>
          )}
          <span className="ac-pick-name">
            {o.name}
            {o.hint && <span className="ac-pick-hint">{o.hint}</span>}
          </span>
          <span className="ac-pick-tick" aria-hidden="true">
            {value === o.code && <AddIcon name="check" size={14} />}
          </span>
        </label>
      ))}
    </div>
  </fieldset>
);

/** A titled part of the last screen. */
const Part = ({ id, title, lead, children }) => (
  <section className="ac-part" aria-labelledby={`ac-${id}-h`}>
    <h2 id={`ac-${id}-h`}>{title}</h2>
    {lead && <p className="ac-desc">{lead}</p>}
    {children}
  </section>
);

const ManualForm = ({ organisation = "", guest = false, onBack }) => {
  const { t, n } = useConsoleText();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const today = isoOf(useToday());
  const { data: countries = [] } = useAreaCountries();
  const [kept] = useState(loadDraft);
  const [d, setD] = useState(() => kept?.d || emptyDraft());
  const [step, setStep] = useState(() =>
    kept ? Math.min(kept.step, guest ? BEFORE_SIGN_IN - 1 : BEFORE_SIGN_IN) : 0,
  );
  const [errors, setErrors] = useState({});
  const [similar, setSimilar] = useState(null);
  const [state, setState] = useState("idle"); // idle | checking | publishing
  const [failure, setFailure] = useState("");
  const opener = useRef(null);
  const typing = useRef(false); // the go-live date is being typed, not picked
  const levelOne = useLevelOne(d.country);
  const key = STEPS[step];

  // A campaign started before signing in stays kept until it is on the calendar, so a reload does not lose it.
  const keep = guest || Boolean(kept);
  useEffect(() => {
    if (keep) saveDraft(d);
  }, [keep, d]);

  const eventName = (ev) => (ev.key ? t(ev.key) : ev.name.trim());
  const opts = { levelOne, countryListed: countries.length > 0, eventName };

  /** Changes the draft and clears the errors of what changed. */
  const set = (patch) => {
    setD((x) => ({ ...x, ...patch }));
    setErrors((x) =>
      Object.fromEntries(
        Object.entries(x).filter(
          ([k]) =>
            !(k in patch) && !(k.startsWith("level-") && "picks" in patch),
        ),
      ),
    );
  };
  const setNext = (next, fields) => {
    setD(next);
    setErrors((x) =>
      Object.fromEntries(
        Object.entries(x).filter(([k]) => !fields.includes(k)),
      ),
    );
  };
  const fail = (e) => {
    setErrors(e);
    focusFirstError(e);
    return Object.keys(e).length > 0;
  };
  const go = (i) => {
    setErrors({});
    setFailure("");
    setStep(i);
  };

  const add = async () => {
    setState("publishing");
    setFailure("");
    try {
      const res = await authed((token) =>
        calendarApi.addToCalendar(
          toDetails(d, { organisation, today, eventName }),
          token,
        ),
      );
      clearDraft();
      track(EVENTS.CAMPAIGN_ADDED, { source: "manual", campaign_type: d.type });
      await queryClient.invalidateQueries({ queryKey: MINE_KEY });
      await queryClient.invalidateQueries({ queryKey: ["calendar-campaigns"] });
      await queryClient.invalidateQueries({ queryKey: ["calendar-overlaps"] });
      navigate(ROUTES.MY_CAMPAIGNS, {
        state: {
          added: nameOf(d),
          addedId: res?.Campaign?.id || null,
        },
      });
    } catch (error) {
      setSimilar(null);
      setState("idle");
      setFailure(
        error?.code === "CAMPAIGN_ALREADY_IN_CALENDAR"
          ? t("SHCC_AC_ALREADY")
          : error?.message || t("SHCC_AC_ADD_FAILED"),
      );
    }
  };

  const publish = async () => {
    opener.current = document.activeElement;
    setState("checking");
    setFailure("");
    try {
      const res = await authed((token) =>
        calendarApi.checkCampaign(
          toDetails(d, { organisation, today, eventName }),
          token,
        ),
      );
      const results = res?.results || [];
      if (results.length) {
        setState("idle");
        setSimilar(results);
        return;
      }
    } catch (error) {
      // The check only advises: a problem the add would also report is shown then; anything else does not block.
      if (error?.status === 401) {
        setState("idle");
        return;
      }
    }
    await add();
  };

  const onContinue = () => {
    if (fail(checkStep(key, d, today, opts))) return;
    if (key === "more") publish();
    else if (guest && step + 1 === BEFORE_SIGN_IN)
      navigate(ROUTES.SIGN_IN, { state: { from: ROUTES.MY_ADD } });
    else go(step + 1);
  };
  const onBackStep = () => (step === 0 ? onBack() : go(step - 1));

  /* ----- the screens ----- */
  const [, title, lead] = STEP_COPY[key];
  const started = hasStarted(d, today);
  const err = (k) => errors[k];
  let body = null;

  if (key === "start") {
    const limits = startLimits(d, today);
    body = (
      <>
        <Cards
          id="running"
          kind="type"
          hidden
          legend={t("SHCC_AC_TITLE_GO_LIVE")}
          options={[
            {
              code: false,
              name: t("SHCC_AC_UPCOMING"),
              hint: t("SHCC_AC_UPCOMING_HINT"),
            },
            {
              code: true,
              name: t("SHCC_AC_RUNNING"),
              hint: t("SHCC_AC_RUNNING_HINT"),
            },
          ]}
          value={d.running}
          onPick={(running) =>
            setNext(pickRunning(d, running, today), ["start"])
          }
        />
        {/* Picking a day goes straight on. A typed date waits for Enter or Continue: a half-typed year is a date too. */}
        <div
          onPointerDown={() => {
            typing.current = false;
          }}
          onKeyDown={(e) => {
            typing.current = true;
            if (e.key === "Enter" && e.target.id === "ac-start") onContinue();
          }}
        >
          <Field
            id="start"
            label={t(d.running ? "SHCC_AC_STARTED_ON" : "SHCC_AC_GO_LIVE")}
            error={err("start")}
          >
            <TextInput
              id="ac-start"
              name="start"
              type="date"
              value={d.start}
              {...limits}
              populators={limits}
              error={err("start") ? t(err("start")[0]) : undefined}
              onChange={(e) => {
                const next = pickStart(d, e.target.value);
                setNext(next, ["start"]);
                if (typing.current || !e.target.value) return;
                if (!fail(checkStep("start", next, today))) go(step + 1);
              }}
            />
          </Field>
        </div>
      </>
    );
  } else if (key === "type") {
    const types = typesFor(d.disease);
    body = (
      <>
        <Cards
          id="disease"
          kind="disease"
          legend={t("SHCC_AC_DISEASE")}
          options={diseaseGroups().map((g) => {
            const look = diseaseOf(diseaseForCode(g.code));
            return {
              code: g.code,
              name: t(g.labelKey),
              icon: <DiseaseIcon k={look.key} size={32} />,
              style: { "--dz": look.colour, "--dz-tint": look.tint },
            };
          })}
          value={d.disease}
          onPick={(code) => setNext(pickDisease(d, code), ["disease", "type"])}
          error={err("disease")}
        />
        {types.length > 0 && (
          <Cards
            key={d.disease}
            id="type"
            kind="type"
            legend={t("SHCC_AC_CAMPAIGN_TYPE")}
            options={types}
            value={d.type}
            onPick={(type) => set({ type })}
            error={err("type")}
          />
        )}
      </>
    );
  } else if (key === "length") {
    const days = lengthOf(d);
    const firstEnd = d.running ? today : d.start;
    body = (
      <>
        <Cards
          id="length"
          kind="length"
          hidden
          legend={t("SHCC_AC_TITLE_LENGTH")}
          options={LENGTHS.map((x) => ({
            code: x,
            name: n(x, "SHCC_AC_N_DAYS"),
            off: endsTooEarly(d, endAfter(d.start, x), today),
          }))}
          value={days}
          onPick={(x) => setNext(pickLength(d, x), ["end"])}
        />
        <div className="ac-grid ac-length">
          <Field id="days" label={t("SHCC_AC_DAYS")} plain>
            <TextInput
              id="ac-days"
              name="days"
              type="text"
              inputMode="numeric"
              value={days ? String(days) : ""}
              onChange={(e) =>
                setNext(
                  pickLength(
                    d,
                    Number.parseInt(
                      e.target.value.replace(/\D/g, "").slice(0, 3),
                      10,
                    ),
                  ),
                  ["end"],
                )
              }
            />
          </Field>
          <Field id="end" label={t("SHCC_AC_END")} error={err("end")}>
            <TextInput
              id="ac-end"
              name="end"
              type="date"
              value={d.end}
              min={firstEnd}
              populators={{ min: firstEnd }}
              error={err("end") ? t(err("end")[0]) : undefined}
              onChange={(e) => setNext(pickEnd(d, e.target.value), ["end"])}
            />
          </Field>
        </div>
        <p className="ac-ends" aria-live="polite">
          {days &&
            !endsTooEarly(d, d.end, today) &&
            t("SHCC_AC_RUNS", {
              dates: fmtRange(toDay(d.start), toDay(d.end)),
            })}
        </p>
      </>
    );
  } else {
    const setEv = (id, patch) => {
      const events = d.events.map((e) => (e.id === id ? { ...e, ...patch } : e));
      setD((x) => ({ ...x, events }));
      // Dates are checked as they are chosen: every event that has both of its dates.
      const found = checkStep(key, { ...d, events }, today, opts);
      const dated = events.filter((e) => e.start && e.end).map((e) => `ev-${e.id}`);
      setErrors((x) => ({
        ...Object.fromEntries(Object.entries(x).filter(([k]) => k !== `ev-${id}` && !dated.includes(k))),
        ...Object.fromEntries(Object.entries(found).filter(([k]) => dated.includes(k))),
      }));
    };
    body = (
      <>
        <Part
          id="where"
          title={t("SHCC_AC_TITLE_WHERE")}
          lead={t("SHCC_AC_LEAD_WHERE")}
        >
          <AreaPicker draft={d} errors={errors} onChange={set} />
        </Part>
        <Part
          id="stage"
          title={t("SHCC_AC_TITLE_STAGE")}
          lead={t(
            started ? "SHCC_AC_LEAD_STAGE_STARTED" : "SHCC_AC_LEAD_STAGE",
          )}
        >
          <fieldset
            className="ac-stages"
            id="ac-stage-wrap"
            aria-describedby={err("stage") ? "ac-stage-error" : undefined}
          >
            <legend className="ma-sr">{t("SHCC_AC_TITLE_STAGE")}</legend>
            {err("stage") && (
              <ErrMsg id="ac-stage-error" error={err("stage")} />
            )}
            {STAGES.map(([code, label, hint, icon]) => {
              // Ongoing only once the start date has passed; then it is the only choice.
              const on = stageNow(d, today) === code;
              const off = started ? code !== "ONGOING" : code === "ONGOING";
              return (
                <label
                  key={code}
                  className={`ac-stage${on ? " is-on" : ""}${off ? " is-off" : ""}`}
                >
                  <input
                    type="radio"
                    name="ac-stage"
                    checked={on}
                    disabled={off}
                    onChange={() => code !== "ONGOING" && set({ stage: code })}
                  />
                  <span className="ac-stage-ic" aria-hidden="true">
                    <AddIcon name={icon} size={24} />
                  </span>
                  <span className="ac-stage-text">
                    <strong>{t(label)}</strong>
                    <span>{t(hint)}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
        </Part>
        <div className="ac-part">
          <Field
            id="name"
            label={t("SHCC_AC_CAMPAIGN_NAME")}
            desc={t("SHCC_AC_CAMPAIGN_NAME_HINT")}
            optional
          >
            <TextInput
              id="ac-name"
              name="name"
              value={d.name}
              maxlength={MAX_NAME}
              onChange={(e) => set({ name: e.target.value.slice(0, MAX_NAME) })}
            />
          </Field>
        </div>
        {!d.showEvents ? (
          <div className="ac-link">
            <Button
              variation="link"
              icon="Add"
              label={t("SHCC_AC_ADD_EVENTS")}
              onClick={() => set({ showEvents: true })}
            />
          </div>
        ) : (
          <section className="ac-box ac-events" aria-labelledby="ac-ev-h">
            <div className="ac-ev-top">
              <h2 id="ac-ev-h">
                {t("SHCC_AC_EVENTS")}{" "}
                <span className="ac-opt">{t("SHCC_AC_OPTIONAL")}</span>
              </h2>
              {/* Changed their mind: close the table and drop what was entered in it. */}
              <div className="ac-ev-x">
                <Button
                  variation="link"
                  size="medium"
                  icon="Close"
                  label=""
                  ariaLabel={t("SHCC_AC_REMOVE_EVENTS")}
                  title={t("SHCC_AC_REMOVE_EVENTS")}
                  onClick={() => {
                    setD((x) => ({
                      ...x,
                      showEvents: false,
                      events: presetEvents(),
                    }));
                    setErrors((x) =>
                      Object.fromEntries(
                        Object.entries(x).filter(([k]) => !k.startsWith("ev-")),
                      ),
                    );
                    window.setTimeout(
                      () =>
                        document
                          .querySelector(".ac-form .ac-link button")
                          ?.focus(),
                      0,
                    );
                  }}
                />
              </div>
            </div>
            <p className="ac-ev-lead">
              {d.start && d.end
                ? t("SHCC_AC_EVENTS_LEAD_DATES", {
                    dates: fmtRange(toDay(d.start), toDay(d.end)),
                  })
                : t("SHCC_AC_EVENTS_LEAD")}
            </p>
            <div className="ac-ev-tbl">
              <div className="ac-ev-head" aria-hidden="true">
                <span>{t("SHCC_AC_EVENT")}</span>
                <span>{t("SHCC_AC_START")}</span>
                <span>{t("SHCC_AC_END")}</span>
                <span />
              </div>
              <ul>
                {d.events.map((ev) => {
                  const k = `ev-${ev.id}`;
                  const name = eventName(ev) || t("SHCC_AC_THIS_EVENT");
                  return (
                    <li
                      key={ev.id}
                      className={`ac-ev${err(k) ? " has-error" : ""}`}
                      id={`ac-${k}-wrap`}
                    >
                      <div className="ac-ev-row">
                        {ev.key ? (
                          <strong className="ac-ev-name">{t(ev.key)}</strong>
                        ) : (
                          <div className="ac-ev-field">
                            <TextInput
                              id={`ac-${k}-name`}
                              name={`${k}-name`}
                              value={ev.name}
                              placeholder={t("SHCC_AC_EVENT_NAME")}
                              ariaLabel={t("SHCC_AC_EVENT_NAME")}
                              onChange={(e) =>
                                setEv(ev.id, { name: e.target.value })
                              }
                            />
                          </div>
                        )}
                        {["start", "end"].map((w) => (
                          <div key={w} className="ac-ev-field">
                            <TextInput
                              id={`ac-${k}-${w}`}
                              name={`${k}-${w}`}
                              type="date"
                              value={ev[w]}
                              min={
                                (w === "end" && ev.start) ||
                                d.start ||
                                undefined
                              }
                              max={d.end || undefined}
                              populators={{
                                min:
                                  (w === "end" && ev.start) ||
                                  d.start ||
                                  undefined,
                                max: d.end || undefined,
                              }}
                              ariaLabel={t(
                                w === "start"
                                  ? "SHCC_AC_EVENT_START_OF"
                                  : "SHCC_AC_EVENT_END_OF",
                                { name },
                              )}
                              onChange={(e) =>
                                setEv(ev.id, { [w]: e.target.value })
                              }
                            />
                          </div>
                        ))}
                        <div className="ac-x">
                          <Button
                            variation="link"
                            size="medium"
                            icon="Delete"
                            label=""
                            ariaLabel={t("SHCC_AC_REMOVE_EVENT", { name })}
                            title={t("SHCC_AC_REMOVE_EVENT", { name })}
                            onClick={() =>
                              setD((x) => ({
                                ...x,
                                events: x.events.filter((y) => y.id !== ev.id),
                              }))
                            }
                          />
                        </div>
                      </div>
                      {err(k) && <ErrMsg id={`ac-${k}-error`} error={err(k)} />}
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="ac-link">
              <Button
                variation="link"
                icon="Add"
                label={t("SHCC_AC_ADD_OWN_EVENT")}
                onClick={() => {
                  const row = ownEvent(d.events);
                  setD((x) => ({ ...x, events: [...x.events, row] }));
                  window.setTimeout(
                    () =>
                      document.getElementById(`ac-ev-${row.id}-name`)?.focus(),
                    0,
                  );
                }}
              />
            </div>
          </section>
        )}
      </>
    );
  }

  /* ----- "Your Campaign Summary": from the second screen on; each point once answered ----- */
  const ty = typeOf(d.type);
  const group = diseaseGroupOf(d.disease);
  const boundaries = pickedCount(d.picks);
  const stage = stageNow(d, today);
  const sum =
    step > 0
      ? [
          {
            key: "when",
            icon: <AddIcon name="calendar" size={22} />,
            label: "SHCC_AC_SUM_DATES",
            value: d.end
              ? fmtRange(toDay(d.start), toDay(d.end))
              : t("SHCC_AC_SUM_STARTS", {
                  date: fmtRange(toDay(d.start), toDay(d.start)),
                }),
            sub: d.end
              ? n(daysBetween(d.start, d.end), "SHCC_AC_N_DAYS")
              : null,
          },
          ty &&
            group && {
              key: "what",
              icon: (
                <DiseaseIcon
                  k={diseaseForCode(group.code) || "other"}
                  size={22}
                />
              ),
              label: "SHCC_AC_SUM_CAMPAIGN",
              value: nameOf(d),
              sub: d.name.trim()
                ? ty.name
                : t("SHCC_AC_SUM_FOR", { disease: t(group.labelKey) }),
            },
          {
            key: "where",
            icon: <AddIcon name="place" size={22} />,
            label: "SHCC_AC_SUM_BOUNDARIES",
            value:
              d.country?.key && boundaries
                ? n(boundaries, "SHCC_AC_N_BOUNDARIES")
                : "",
            sub: d.country?.name
              ? t("SHCC_AC_SUM_IN", { country: d.country.name })
              : null,
          },
          {
            key: "stage",
            icon: <AddIcon name={STAGE_ICON[stage] || "schedule"} size={22} />,
            label: "SHCC_AC_SUM_STAGE",
            value: stage ? t(STAGES.find((s) => s[0] === stage)[1]) : "",
            sub: stage ? t(STAGE_SUB[stage]) : null,
          },
        ].filter((it) => it && it.value)
      : [];
  const aside = sum.length ? (
    <aside className="ac-side" aria-labelledby="ac-sum-h">
      <h2 id="ac-sum-h">
        <AddIcon name="summary" />
        {t("SHCC_AC_SUMMARY")}
      </h2>
      <ul>
        {sum.map((it) => (
          <li key={it.key}>
            <span className="ac-side-ic" aria-hidden="true">
              {it.icon}
            </span>
            <span className="ac-side-text">
              <span className="ac-side-k">{t(it.label)}</span>
              <strong>{it.value}</strong>
              {it.sub && <span className="ac-side-sub">{it.sub}</span>}
            </span>
          </li>
        ))}
      </ul>
    </aside>
  ) : null;

  const steps = Object.fromEntries(
    STEPS.map((s, i) => [i, t(STEP_COPY[s][0])]),
  );
  const stepper = (
    <div className="ac-stepper-wrap" style={{ "--n": STEPS.length }}>
      {/* A plain box a little wider than the card, so the first and last steps' circles line up with its edges. */}
      <div className="ac-stepper-in">
        <Stepper
          customSteps={steps}
          totalSteps={STEPS.length}
          currentStep={step + 1}
          // Only finished steps can be opened again.
          onStepClick={(i) => i < step && go(i)}
        />
      </div>
    </div>
  );
  const busy = state !== "idle";
  const primary =
    key === "more" ? (
      <Button
        variation="primary"
        size="medium"
        label={t(busy ? "SHCC_AC_PUBLISHING" : "SHCC_AC_PUBLISH")}
        onClick={onContinue}
        isDisabled={busy}
      />
    ) : key === "start" && !d.start ? null : (
      <Button
        variation="primary"
        size="medium"
        label={t("SHCC_AC_CONTINUE")}
        onClick={onContinue}
      />
    );

  return (
    <>
      <AddLayout
        screen={key}
        title={t(title)}
        lead={t(lead)}
        stepper={stepper}
        aside={aside}
        onBack={onBackStep}
        primary={primary}
        guest={guest}
      >
        {body}
        {guest && key === "start" && (
          <div className="ac-link">
            <Button
              variation="link"
              label={t("SHCC_AC_GUEST_CONNECT")}
              onClick={() => {
                clearDraft();
                navigate(ROUTES.SIGN_IN, { state: { from: ROUTES.MY_ADD } });
              }}
            />
          </div>
        )}
        {guest && key === "length" && (
          <p className="ac-next">{t("SHCC_AC_GUEST_NEXT")}</p>
        )}
        {failure && (
          <ErrorToast
            title={t("SHCC_AC_ADD_FAILED_TITLE")}
            text={failure}
            onClose={() => setFailure("")}
          />
        )}
      </AddLayout>
      {similar && (
        <OverlapPopup
          results={similar}
          busy={state === "publishing"}
          mine={{
            name: ty?.name || d.type,
            disease: d.disease,
            type: d.type,
            start: d.start,
            end: d.end,
            boundaries: Math.max(1, deepest(d.picks).length),
            country: d.country?.name || "",
          }}
          onEdit={() => {
            setSimilar(null);
            // Back to edit: keyboard focus returns to where it was before the popup (Publish).
            requestAnimationFrame(() => opener.current?.focus?.());
          }}
          onPublish={add}
          onSend={(message) =>
            authed((token) =>
              calendarApi.messageOwner(
                toDetails(d, { organisation, today, eventName }),
                message,
                token,
              ),
            )
          }
          findDates={() =>
            findFreeDates({
              start: d.start,
              end: d.end,
              results: similar,
              today,
              check: (start, end) =>
                authed((token) =>
                  calendarApi.checkCampaign(
                    toDetails(moveTo(d, { start, end }), {
                      organisation,
                      today,
                      eventName,
                    }),
                    token,
                  ),
                ).then((res) => res?.results || []),
            })
          }
          onDates={(dates) => {
            setD((x) => ({
              ...moveTo(x, dates),
              running: x.running && dates.start <= today,
            }));
            setSimilar(null);
            requestAnimationFrame(() => opener.current?.focus?.());
          }}
        />
      )}
    </>
  );
};

export default ManualForm;
