/**
 * Adding one campaign by hand (design prototype Connect.tsx, "Add details manually"): one question a screen,
 * then a review. Publishing first asks the calendar for overlaps (_check, which saves nothing); when there are
 * any, the partner sees them and decides. Then the campaign is added (addToCalendar).
 */
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ROUTES } from "../../config/routes";
import { calendarApi } from "../../services/calendarApi";
import { track, EVENTS } from "../../telemetry";
import { fmtRange, toDay } from "../calendar-view/dates";
import { checkStep, emptyDraft, firstProblem, platformOf, STEPS, toDetails } from "./addCampaign";
import {
  AlertCard,
  Button,
  Card,
  CardText,
  Dropdown,
  ErrorMessage,
  Footer,
  LabelFieldPair,
  PopUp,
  RadioButtons,
  Stepper,
  SummaryCard,
  Tag,
  TextInput,
} from "@egovernments/digit-ui-components";
import AreaPicker from "./AreaPicker";
import { authed } from "./session";
import { MINE_KEY, useCampaignTypes, useConsoleText } from "./useConsole";

const STEP_TITLE = {
  details: ["SHCC_CS_STEP_DETAILS", "SHCC_CS_STEP_DETAILS_LEAD"],
  dates: ["SHCC_CS_STEP_DATES", "SHCC_CS_STEP_DATES_LEAD"],
  where: ["SHCC_CS_STEP_WHERE", "SHCC_CS_STEP_WHERE_LEAD"],
  stage: ["SHCC_CS_STEP_STAGE", "SHCC_CS_STEP_STAGE_LEAD"],
  review: ["SHCC_CS_STEP_REVIEW", "SHCC_CS_STEP_REVIEW_LEAD"],
};
const STAGES = [
  ["PLANNED", "SHCC_CS_STAGE_PLANNED", "SHCC_CS_STAGE_PLANNED_HINT"],
  ["CONFIRMED", "SHCC_CS_STAGE_CONFIRMED", "SHCC_CS_STAGE_CONFIRMED_HINT"],
];

/** A question: its visible label (tied to the input by id), an optional hint, the input, and its error. */
const Field = ({ id, label, hint, error, children, labelFor = true }) => {
  const { t } = useConsoleText();
  return (
    <LabelFieldPair vertical removeMargin className="cs-field">
      {labelFor ? (
        <label htmlFor={id}>{label}</label>
      ) : (
        <span className="cs-field-label" aria-hidden="true">
          {label}
        </span>
      )}
      {hint && <p className="cs-hint">{hint}</p>}
      {children}
      {error && (
        <div id={`${id}-error`}>
          <ErrorMessage message={t(error)} showIcon />
        </div>
      )}
    </LabelFieldPair>
  );
};

/** Other campaigns the new one would overlap (from _check): the partner goes back or publishes anyway. */
export const SimilarAlert = ({ results, onEdit, onPublish, busy }) => {
  const { t } = useConsoleText();
  const ref = useRef(null);
  useEffect(() => ref.current?.focus(), []);
  // DIGIT's PopUp draws the overlay and card but gives them no dialog role, so the content carries it,
  // with the two choices inside so they belong to the dialog.
  return (
    <PopUp className="cs-similar-pop" onClose={onEdit} onOverlayClick={onEdit}>
      <div className="cs-alert" role="alertdialog" aria-modal="true" aria-labelledby="cs-alert-h" aria-describedby="cs-alert-p">
        <h2 id="cs-alert-h" ref={ref} tabIndex={-1}>
          {t("SHCC_CS_SIMILAR_TITLE")}
        </h2>
        <p id="cs-alert-p">{t("SHCC_CS_SIMILAR_LEAD")}</p>
        <ul className="cs-similar">
          {results.map((r, i) => {
            const o = r.otherCampaign || {};
            const s = toDay(o.startDate);
            const e = toDay(o.endDate);
            return (
              <li key={r.clashId || o.id || i}>
                <strong>{o.campaignName || o.campaignNumber || t("SHCC_CS_A_CAMPAIGN")}</strong>
                <span>
                  {[o.organisationName, s !== null && e !== null ? fmtRange(s, e) : null].filter(Boolean).join(" · ")}
                </span>
                <Tag
                  className="cs-match"
                  type={r.strength === "STRONG" ? "error" : "warning"}
                  label={t(r.strength === "STRONG" ? "SHCC_CS_MATCH_STRONG" : "SHCC_CS_MATCH_GOOD", { score: r.matchScore ?? 0 })}
                />
                {r.reason && <span>{r.reason}</span>}
              </li>
            );
          })}
        </ul>
        <div className="cs-actions">
          <Button variation="primary" label={t("SHCC_CS_GO_BACK_EDIT")} onClick={onEdit} />
          <Button variation="secondary" label={t("SHCC_CS_PUBLISH_ANYWAY")} onClick={onPublish} isDisabled={busy} />
        </div>
      </div>
    </PopUp>
  );
};

const ManualForm = ({ platform = "MANUAL", organisation = "", onBack }) => {
  const { t } = useConsoleText();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: types = [], isError: typesFailed } = useCampaignTypes();
  const p = platformOf(platform);
  const [draft, setDraft] = useState(() => emptyDraft(organisation));
  const [step, setStep] = useState(0);
  const [fromReview, setFromReview] = useState(false);
  const [errors, setErrors] = useState({});
  const [similar, setSimilar] = useState(null);
  const [state, setState] = useState("idle"); // idle | checking | publishing
  const [failure, setFailure] = useState("");
  const heading = useRef(null);
  const key = STEPS[step];

  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  const set = (patch) => {
    setDraft((d) => ({ ...d, ...patch }));
    setErrors({});
  };
  const goTo = (i) => {
    setStep(i);
    setErrors({});
  };
  const next = () => {
    const e = checkStep(key, draft);
    if (Object.keys(e).length) {
      setErrors(e);
      return;
    }
    goTo(fromReview ? STEPS.length - 1 : step + 1);
  };
  const back = () => (step === 0 ? onBack() : goTo(fromReview ? STEPS.length - 1 : step - 1));
  const change = (s) => {
    setFromReview(true);
    goTo(STEPS.indexOf(s));
  };

  const add = async () => {
    setState("publishing");
    setFailure("");
    try {
      await authed((token) => calendarApi.addToCalendar(toDetails(draft, platform), token));
      track(EVENTS.CAMPAIGN_ADDED, { source: platform.toLowerCase(), campaign_type: draft.type });
      await queryClient.invalidateQueries({ queryKey: MINE_KEY });
      await queryClient.invalidateQueries({ queryKey: ["calendar-campaigns"] });
      await queryClient.invalidateQueries({ queryKey: ["calendar-overlaps"] });
      navigate(ROUTES.MY_CAMPAIGNS, { state: { added: draft.name.trim() } });
    } catch (error) {
      setSimilar(null);
      setState("idle");
      setFailure(error?.code === "CAMPAIGN_ALREADY_IN_CALENDAR" ? t("SHCC_CS_ALREADY_IN_CALENDAR") : error?.message || t("SHCC_CS_ADD_FAILED"));
    }
  };

  const publish = async () => {
    const problem = firstProblem(draft);
    if (problem) {
      change(problem);
      setErrors(checkStep(problem, draft));
      return;
    }
    setState("checking");
    setFailure("");
    try {
      const res = await authed((token) => calendarApi.checkCampaign(toDetails(draft, platform), token));
      const results = res?.results || [];
      if (results.length) {
        setState("idle");
        setSimilar(results);
        return;
      }
    } catch (error) {
      // The check only advises: a problem the add would also report is shown then; anything else does not block.
      if (error?.status === 401) return;
    }
    await add();
  };

  const [title, lead] = STEP_TITLE[key];
  const typeName = types.find((x) => x.code === draft.type)?.name || draft.type;
  const stages = STAGES.map(([code, label, hint]) => ({ code, name: t(label), hint: t(hint) }));
  const stage = stages.find((s) => s.code === draft.stage);
  const steps = Object.fromEntries(STEPS.map((s, i) => [i, t(STEP_TITLE[s][0])]));
  const review = [
    ["details", "SHCC_CS_FIELD_NAME", draft.name],
    ["details", "SHCC_CS_FIELD_TYPE", typeName],
    ["details", "SHCC_CS_FIELD_ORGANISATION", draft.organisation || "—"],
    ["dates", "SHCC_CS_FIELD_DATES", draft.start && draft.end ? fmtRange(toDay(draft.start), toDay(draft.end)) : "—"],
    ["dates", "SHCC_CS_ACTIVITIES", draft.activities.length ? draft.activities.map((a) => a.what).join(", ") : "—"],
    ["where", "SHCC_CS_FIELD_COUNTRY", draft.country || "—"],
    ["where", "SHCC_CS_FIELD_PLACES", draft.areas.length ? draft.areas.join("; ") : t("SHCC_CS_WHOLE_COUNTRY_SHORT")],
    ["stage", "SHCC_CS_FIELD_STAGE", stage ? stage.name : "—"],
  ];
  const input = (id, value, onChange, extra = {}) => ({ id, name: id, value, onChange: (e) => onChange(e.target.value), ...extra });

  return (
    <div className="cs-add">
      <Stepper
        className="cs-stepper"
        customSteps={steps}
        totalSteps={STEPS.length}
        currentStep={step + 1}
        // Only finished steps can be opened again.
        onStepClick={(i) => i < step && goTo(i)}
      />
      <p className="cs-step-count">{t("SHCC_CS_STEP_OF", { n: step + 1, total: STEPS.length })}</p>
      <h1 ref={heading} tabIndex={-1}>
        {t(title)}
      </h1>
      <CardText className="cs-lead">{t(lead)}</CardText>
      {platform !== "MANUAL" && <AlertCard variant="default" label={t(p.name)} text={t("SHCC_CS_FROM_PLATFORM_NOTE", { platform: t(p.name) })} />}

      <Card className="cs-box cs-step">
        {key === "details" && (
          <>
            <Field id="cs-name" label={t("SHCC_CS_FIELD_NAME")} hint={t("SHCC_CS_NAME_HINT")} error={errors.name}>
              <TextInput {...input("cs-name", draft.name, (name) => set({ name }), { label: t("SHCC_CS_FIELD_NAME"), maxlength: 512, error: errors.name })} />
            </Field>
            <Field id="cs-type" label={t("SHCC_CS_FIELD_TYPE")} error={errors.type} labelFor={false}>
              <Dropdown
                option={types}
                optionKey="name"
                selected={types.find((x) => x.code === draft.type)}
                select={(o) => set({ type: o.code })}
                placeholder={t("SHCC_CS_CHOOSE_TYPE")}
                ariaLabel={t("SHCC_CS_FIELD_TYPE")}
                isSearchable
              />
              {typesFailed && <ErrorMessage message={t("SHCC_CS_TYPES_FAILED")} />}
            </Field>
            {p.idLabel && (
              <Field id="cs-ext" label={t(p.idLabel)} hint={t(p.idHint)}>
                <TextInput {...input("cs-ext", draft.externalId, (externalId) => set({ externalId }), { label: t(p.idLabel), maxlength: 128 })} />
              </Field>
            )}
            <Field id="cs-org" label={t("SHCC_CS_FIELD_ORGANISATION")} hint={t("SHCC_CS_ORG_FIELD_HINT")}>
              <TextInput {...input("cs-org", draft.organisation, (organisation) => set({ organisation }), { label: t("SHCC_CS_FIELD_ORGANISATION"), maxlength: 256 })} />
            </Field>
            <Field id="cs-plan" label={t("SHCC_CS_FIELD_PLAN")} hint={t("SHCC_CS_PLAN_HINT")} error={errors.planUrl}>
              <TextInput {...input("cs-plan", draft.planUrl, (planUrl) => set({ planUrl }), { label: t("SHCC_CS_FIELD_PLAN"), type: "url", error: errors.planUrl })} />
            </Field>
          </>
        )}

        {key === "dates" && (
          <>
            <div className="cs-two">
              <Field id="cs-start" label={t("SHCC_CS_FIELD_START")} error={errors.start}>
                <TextInput {...input("cs-start", draft.start, (start) => set({ start }), { label: t("SHCC_CS_FIELD_START"), type: "date", error: errors.start })} />
              </Field>
              <Field id="cs-end" label={t("SHCC_CS_FIELD_END")} error={errors.end}>
                <TextInput {...input("cs-end", draft.end, (end) => set({ end }), { label: t("SHCC_CS_FIELD_END"), type: "date", min: draft.start || undefined, error: errors.end })} />
              </Field>
            </div>
            <section className="cs-steps" aria-labelledby="cs-steps-h">
              <h2 id="cs-steps-h">
                {t("SHCC_CS_ACTIVITIES")} <span className="cs-opt">{t("SHCC_CS_OPTIONAL")}</span>
              </h2>
              <p className="cs-hint">{t("SHCC_CS_ACTIVITIES_HINT")}</p>
              {draft.activities.map((a, i) => {
                const update = (patch) => set({ activities: draft.activities.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
                return (
                  <fieldset key={i} className="cs-activity">
                    <legend>{t("SHCC_CS_ACTIVITY_N", { n: i + 1 })}</legend>
                    <Field id={`cs-what-${i}`} label={t("SHCC_CS_ACTIVITY_WHAT")} error={errors[`what-${i}`]}>
                      <TextInput {...input(`cs-what-${i}`, a.what, (what) => update({ what }), { label: t("SHCC_CS_ACTIVITY_WHAT"), maxlength: 200, error: errors[`what-${i}`] })} />
                    </Field>
                    <div className="cs-two">
                      <Field id={`cs-as-${i}`} label={t("SHCC_CS_FIELD_START")}>
                        <TextInput {...input(`cs-as-${i}`, a.start, (start) => update({ start }), { label: t("SHCC_CS_FIELD_START"), type: "date" })} />
                      </Field>
                      <Field id={`cs-ae-${i}`} label={t("SHCC_CS_FIELD_END")} error={errors[`when-${i}`]}>
                        <TextInput {...input(`cs-ae-${i}`, a.end, (end) => update({ end }), { label: t("SHCC_CS_FIELD_END"), type: "date", error: errors[`when-${i}`] })} />
                      </Field>
                    </div>
                    <Button
                      variation="link"
                      icon="Delete"
                      label={t("SHCC_CS_REMOVE_ACTIVITY", { n: i + 1 })}
                      onClick={() => set({ activities: draft.activities.filter((_, j) => j !== i) })}
                    />
                  </fieldset>
                );
              })}
              {draft.activities.length < 20 && (
                <Button
                  variation="link"
                  icon="Add"
                  label={t("SHCC_CS_ADD_ACTIVITY")}
                  onClick={() => set({ activities: [...draft.activities, { what: "", start: draft.start, end: draft.end }] })}
                />
              )}
            </section>
          </>
        )}

        {key === "where" && (
          <AreaPicker country={draft.country} areas={draft.areas} errors={errors} onCountry={(country) => set({ country })} onAreas={(areas) => set({ areas })} />
        )}

        {key === "stage" && (
          <div className="cs-stage">
            <RadioButtons
              name="cs-stage"
              label={t("SHCC_CS_STEP_STAGE")}
              options={stages}
              optionsKey="name"
              selectedOption={stage}
              onSelect={(o) => set({ stage: o.code })}
              alignVertical
            />
            <dl className="cs-dl cs-stage-hints">
              {stages.map((s) => (
                <div key={s.code}>
                  <dt>{s.name}</dt>
                  <dd>{s.hint}</dd>
                </div>
              ))}
            </dl>
            {errors.stage && <ErrorMessage message={t(errors.stage)} showIcon />}
          </div>
        )}

        {key === "review" && (
          <SummaryCard
            className="cs-review"
            sections={[
              {
                fieldPairs: review.map(([s, label, value]) => ({
                  label: t(label),
                  value,
                  inline: true,
                  type: "custom",
                  renderCustomContent: (v) => (
                    <span className="cs-review-val">
                      <span>{v}</span>
                      <Button variation="link" size="small" label={t("SHCC_CS_CHANGE")} ariaLabel={`${t("SHCC_CS_CHANGE")} ${t(label)}`} onClick={() => change(s)} />
                    </span>
                  ),
                })),
              },
            ]}
          />
        )}
      </Card>

      {failure && <ErrorMessage message={failure} showIcon />}

      <Footer
        className="cs-footer"
        actionFields={[
          <Button key="back" variation="secondary" icon="ArrowBack" label={t("SHCC_CS_BACK")} onClick={back} />,
          key === "review" ? (
            <Button key="go" variation="primary" label={t(state === "idle" ? "SHCC_CS_PUBLISH" : "SHCC_CS_PUBLISHING")} onClick={publish} isDisabled={state !== "idle"} />
          ) : (
            <Button key="go" variation="primary" label={t(fromReview ? "SHCC_CS_BACK_TO_REVIEW" : "SHCC_CS_CONTINUE")} onClick={next} />
          ),
        ]}
      />

      {similar && (
        <SimilarAlert
          results={similar}
          busy={state === "publishing"}
          onEdit={() => {
            setSimilar(null);
            change("details");
          }}
          onPublish={add}
        />
      )}
    </div>
  );
};

export default ManualForm;
