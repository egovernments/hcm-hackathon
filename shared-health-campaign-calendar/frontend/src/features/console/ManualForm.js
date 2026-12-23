/**
 * "Add details manually" (design prototype Connect.tsx): the DIGIT Stepper over four questions (Type, When,
 * Where, Stage), one a screen, with "Your Campaign Summary" beside them once the type is chosen. Publish (on the
 * Stage step) first asks the calendar for overlaps (_check, which saves nothing): when there are any, the
 * partner sees them and decides. Then the campaign is added (addToCalendar) and they land on My Campaigns.
 */
import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  Button,
  Dropdown,
  Stepper,
  TextInput,
} from "@egovernments/digit-ui-components";
import { ROUTES } from "../../config/routes";
import { calendarApi } from "../../services/calendarApi";
import { track, EVENTS } from "../../telemetry";
import { fmtRange, toDay } from "../calendar-view/dates";
import { DiseaseIcon } from "../calendar-view/icons";
import { diseaseForCode } from "../calendar-view/model";
import {
  MAX_NAME,
  checkStep,
  daysBetween,
  deepest,
  diseaseGroupOf,
  diseaseGroups,
  emptyDraft,
  hasStarted,
  nameOf,
  ownEvent,
  pickDisease,
  pickedCount,
  pickEnd,
  pickStart,
  presetEvents,
  stageNow,
  STEPS,
  toDetails,
  todayIso,
  typeOf,
  typesFor,
} from "./addCampaign";
import AddLayout, { ErrMsg, ErrorToast, Field, focusFirstError } from "./AddLayout";
import { AddIcon } from "./addIcons";
import AreaPicker, { useLevelOne } from "./AreaPicker";
import { findFreeDates, moveTo } from "./freeDates";
import OverlapPopup from "./OverlapPopup";
import { authed } from "./session";
import { MINE_KEY, useAreaCountries, useConsoleText } from "./useConsole";

const STEP_COPY = {
  type: ["SHCC_AC_STEP_TYPE", "SHCC_AC_TITLE_TYPE", "SHCC_AC_LEAD_TYPE"],
  when: ["SHCC_AC_STEP_WHEN", "SHCC_AC_TITLE_WHEN", "SHCC_AC_LEAD_WHEN"],
  where: ["SHCC_AC_STEP_WHERE", "SHCC_AC_TITLE_WHERE", "SHCC_AC_LEAD_WHERE"],
  stage: ["SHCC_AC_STEP_STAGE", "SHCC_AC_TITLE_STAGE", "SHCC_AC_LEAD_STAGE"],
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

const ManualForm = ({ organisation = "", onBack }) => {
  const { t, n } = useConsoleText();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const today = useMemo(() => todayIso(), []);
  const { data: countries = [] } = useAreaCountries();
  const [d, setD] = useState(emptyDraft);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState({});
  const [similar, setSimilar] = useState(null);
  const [state, setState] = useState("idle"); // idle | checking | publishing
  const [failure, setFailure] = useState("");
  const opener = useRef(null);
  const levelOne = useLevelOne(d.country);
  const key = STEPS[step];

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
    if (key === "stage") publish();
    else go(step + 1);
  };
  const onBackStep = () => (step === 0 ? onBack() : go(step - 1));

  /* ----- the screens ----- */
  const [, title, lead] = STEP_COPY[key];
  const started = hasStarted(d, today);
  const err = (k) => errors[k];
  let body = null;

  if (key === "type") {
    const groups = diseaseGroups().map((g) => ({
      code: g.code,
      name: t(g.labelKey),
    }));
    const types = typesFor(d.disease).map((x) => ({
      code: x.code,
      name: x.name,
    }));
    body = (
      <>
        <Field
          id="disease"
          label={t("SHCC_AC_DISEASE")}
          error={err("disease")}
          labelFor={false}
        >
          <Dropdown
            option={groups}
            optionKey="name"
            selected={groups.find((o) => o.code === d.disease)}
            select={(o) => setNext(pickDisease(d, o.code), ["disease"])}
            placeholder={t("SHCC_AC_CHOOSE_DISEASE")}
            ariaLabel={t("SHCC_AC_DISEASE")}
            isSearchable
            t={(x) => x}
          />
        </Field>
        <Field
          id="type"
          label={t("SHCC_AC_CAMPAIGN_TYPE")}
          error={err("type")}
          labelFor={false}
        >
          <Dropdown
            key={d.disease || "none"}
            option={types}
            optionKey="name"
            selected={types.find((o) => o.code === d.type)}
            select={(o) => set({ type: o.code })}
            placeholder={t(
              d.disease
                ? "SHCC_AC_CHOOSE_TYPE"
                : "SHCC_AC_CHOOSE_DISEASE_FIRST",
            )}
            ariaLabel={t("SHCC_AC_CAMPAIGN_TYPE")}
            disabled={!d.disease}
            isSearchable
            t={(x) => x}
          />
        </Field>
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
      </>
    );
  } else if (key === "when") {
    const setEv = (id, patch) => {
      setD((x) => ({
        ...x,
        events: x.events.map((e) => (e.id === id ? { ...e, ...patch } : e)),
      }));
      setErrors((x) =>
        Object.fromEntries(Object.entries(x).filter(([k]) => k !== `ev-${id}`)),
      );
    };
    body = (
      <>
        <div className="ac-grid">
          <Field id="start" label={t("SHCC_AC_START")} error={err("start")}>
            <TextInput
              id="ac-start"
              name="start"
              type="date"
              value={d.start}
              error={err("start") ? t(err("start")[0]) : undefined}
              onChange={(e) =>
                setNext(pickStart(d, e.target.value), ["start", "end"])
              }
            />
          </Field>
          <Field id="end" label={t("SHCC_AC_END")} error={err("end")}>
            <TextInput
              id="ac-end"
              name="end"
              type="date"
              value={d.end}
              min={d.start || undefined}
              populators={d.start ? { min: d.start } : undefined}
              error={err("end") ? t(err("end")[0]) : undefined}
              onChange={(e) => setNext(pickEnd(d, e.target.value), ["end"])}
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
  } else if (key === "where") {
    body = <AreaPicker draft={d} errors={errors} onChange={set} />;
  } else {
    body = (
      <fieldset
        className="ac-stages"
        id="ac-stage-wrap"
        aria-describedby={err("stage") ? "ac-stage-error" : undefined}
      >
        <legend className="ma-sr">{t("SHCC_AC_TITLE_STAGE")}</legend>
        {err("stage") && <ErrMsg id="ac-stage-error" error={err("stage")} />}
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
    );
  }

  /* ----- "Your Campaign Summary": once disease and type are chosen; each point once answered ----- */
  const ty = typeOf(d.type);
  const group = diseaseGroupOf(d.disease);
  const boundaries = pickedCount(d.picks);
  const stage = stageNow(d, today);
  const sum =
    ty && group
      ? [
          {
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
            key: "when",
            icon: <AddIcon name="calendar" size={22} />,
            label: "SHCC_AC_SUM_DATES",
            value:
              d.start && d.end ? fmtRange(toDay(d.start), toDay(d.end)) : "",
            sub:
              d.start && d.end
                ? n(daysBetween(d.start, d.end), "SHCC_AC_N_DAYS")
                : null,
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
        ].filter((it) => it.value)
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
    key === "stage" ? (
      <Button
        variation="primary"
        size="medium"
        label={t(busy ? "SHCC_AC_PUBLISHING" : "SHCC_AC_PUBLISH")}
        onClick={onContinue}
        isDisabled={busy}
      />
    ) : (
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
        lead={
          key === "stage" && started ? t("SHCC_AC_LEAD_STAGE_STARTED") : t(lead)
        }
        stepper={stepper}
        aside={aside}
        onBack={onBackStep}
        primary={primary}
      >
        {body}
        {failure && <ErrorToast title={t("SHCC_AC_ADD_FAILED_TITLE")} text={failure} onClose={() => setFailure("")} />}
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
            setD((x) => moveTo(x, dates));
            setSimilar(null);
            requestAnimationFrame(() => opener.current?.focus?.());
          }}
        />
      )}
    </>
  );
};

export default ManualForm;
