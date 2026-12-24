import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertCard, Card, Button, Footer, TextInput, TextArea, Dropdown, Switch, Loader, Toast } from "@egovernments/digit-ui-components";
import { I18N_KEYS } from "../../../utils/i18nKeyConstants";
import { loadRuleset, saveRuleset } from "../../../utils/severityRulesetApi";
import { applyForm, CAUSE_CONDITIONS, errorOf, freeSeverities, LIMITS, limitsOf, newCause, newLevel, partsOf, placeholdersOf, sentenceOf, SEVERITIES, toForm } from "../../../utils/severityRulesets";
// English fallbacks until the keys are added to the localisation service.
import DEFAULTS from "../../../../severity-rulesets-i18n-en.json";

const K = I18N_KEYS.SEVERITY_RULESETS;
const HEAD = { display: "flex", alignItems: "center", gap: "1.5rem" };
const OPEN = { flex: 1, display: "flex", alignItems: "center", gap: "1rem", padding: 0, border: 0, background: "none", font: "inherit", color: "inherit", textAlign: "left", cursor: "pointer" };
const PART = { borderTop: "1px solid #D6D5D4", paddingTop: "1rem", display: "flex", flexDirection: "column", alignItems: "stretch", gap: "0.5rem" };
const TITLE = { fontWeight: "700", fontSize: "1rem", margin: 0 };
const HINT = { color: "#505A5F", margin: 0 };
// Every severity and every action is one of these: a sentence, its result, and Delete.
const ROW = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem 1rem", padding: "0.75rem 1rem", border: "1px solid #D6D5D4", borderRadius: "0.25rem", background: "#FAFAFA" };
const SENTENCE = { flex: "1 1 20rem", display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.375rem" };
const END = { width: "6rem", display: "flex", justifyContent: "flex-end" };
// As high as its text, so that a long action can be read. A browser that does not know fieldSizing shows two lines.
const ACTION_FIELD = { fieldSizing: "content", minHeight: "4rem", height: "auto", resize: "vertical", background: "#FFFFFF" };

const replaceAt = (list, i, part) => list.map((old, j) => (j === i ? { ...old, ...part } : old));
const removeAt = (list, i) => list.filter((_, j) => j !== i);

const LinkButton = ({ icon, label, name, onClick }) => <Button label={label} title={`${label}: ${name}`} ariaLabel={`${label}: ${name}`} variation="link" size="medium" icon={icon} onClick={onClick} />;

// "At least {min_count} refusals" with a field in the place of each {word}.
const Sentence = ({ text, field }) =>
  text.split(/(\{\w+\})/).map((part, i) => <React.Fragment key={i}>{/^\{\w+\}$/.test(part) ? field(part.slice(1, -1)) : part.trim() && <span>{part.trim()}</span>}</React.Fragment>);

// The console's own dropdown. options: [{code, name}]
const Select = ({ id, label, width, options, value, placeholder, onChange }) => (
  <div style={{ width, maxWidth: "100%" }}>
    <Dropdown id={id} ariaLabel={label} option={options} optionKey="name" selected={options.find(({ code }) => code === value)} select={({ code }) => onChange(code)} placeholder={placeholder} t={(text) => text} showToolTip />
  </div>
);

const SeveritySelect = ({ tr, severities, ...rest }) => <Select {...rest} width="9rem" placeholder={tr(K.CHOOSE)} options={severities.map((code) => ({ code, name: tr(K[code.toUpperCase()]) }))} />;

// "at least [50] are missed". Only the number can be changed. The cause of a new action is chosen from a list first. A rule from the defaults can have two, joined by "and": their numbers can be changed.
const Conditions = ({ id, ruleId, name, when, onChange, tr }) => {
  const textOf = (key) => (K[`IF_${key.toUpperCase()}`] ? tr(K[`IF_${key.toUpperCase()}`]) : `${key} {value}`);
  const nameOf = (key) => textOf(key).replace("{value}", "\u2026");
  const keys = Object.keys(when);
  if (!keys.length) {
    const options = (CAUSE_CONDITIONS[ruleId] || []).map((code) => ({ code, name: nameOf(code) }));
    return <Select id={`${id}-condition`} label={`${name}: ${tr(K.CHOOSE_CAUSE)}`} width="28rem" options={options} placeholder={tr(K.CHOOSE_CAUSE)} onChange={(key) => onChange({ [key]: "" })} />;
  }
  return keys.map((key, i) => (
    <React.Fragment key={key}>
      {i > 0 && <span>{tr(K.AND)}</span>}
      <Sentence
        text={textOf(key)}
        field={() => (
          <div style={{ width: "5rem" }}>
            <TextInput type="number" min={0} step="any" id={`${id}-${key}`} ariaLabel={`${name}: ${nameOf(key)}`} value={when[key]} onChange={(e) => onChange({ ...when, [key]: e.target.value })} />
          </div>
        )}
      />
    </React.Fragment>
  ));
};

// One rule: a row that says when it fires. Opened, everything in it can be changed.
const RuleCard = ({ rule, value, error, isOpen, onOpen, onChange, tr }) => {
  const { ruleId } = rule;
  const name = rule.name || ruleId;
  const { limits, levels, causes } = value;
  const parts = partsOf(rule);
  const free = freeSeverities(value);
  // A line can change to a severity that no other line has.
  const choices = (own) => SEVERITIES.filter((s) => s === own || free.includes(s));
  const canAddSeverity = parts.levels && free.length > levels.filter(({ severity }) => !severity).length;
  const when = tr(K[`WHEN_${ruleId}`] || "") || limitsOf(rule).map((limit) => `{${limit}}`).join(" ");
  const words = placeholdersOf(ruleId, { spare_min: 0 });
  const limitField = (limit) => {
    const { scale, ...input } = LIMITS[limit];
    return (
      <div style={{ width: input.type === "time" ? "8rem" : "5rem" }}>
        <TextInput {...input} id={`${ruleId}-${limit}`} ariaLabel={`${name}: ${tr(K[limit.toUpperCase()])}`} value={limits[limit]} onChange={(e) => onChange({ limits: { ...limits, [limit]: e.target.value } })} />
      </div>
    );
  };
  const actionRow = (id, sentence, label, action, onAction, onRemove) => (
    <div key={id} style={ROW}>
      <div style={SENTENCE}>{sentence}</div>
      <div style={END}>{onRemove && <LinkButton icon="Delete" label={tr(K.DELETE)} name={label} onClick={onRemove} />}</div>
      <div style={{ flex: "1 1 100%" }}>
        <TextArea style={ACTION_FIELD} id={`${ruleId}-action-${id}`} ariaLabel={`${label}: ${tr(K.NEXT_BEST_ACTION)}`} value={action} onChange={(e) => onAction(e.target.value)} />
      </div>
    </div>
  );
  return (
    <Card style={{ marginBottom: "0.75rem", padding: "1rem 1.5rem", gap: "1rem" }}>
      <div style={HEAD}>
        <button type="button" style={OPEN} aria-expanded={isOpen} aria-controls={`${ruleId}-details`} onClick={onOpen}>
          <span aria-hidden="true" style={{ color: "#C84C0E", transform: isOpen ? "rotate(90deg)" : "none" }}>&#9654;</span>
          <span style={{ flex: 1, opacity: value.enabled ? 1 : 0.6 }}>
            <strong style={{ display: "block", fontSize: "1.125rem", color: "#0B4B66" }}>{name}</strong>
            {!isOpen && <span>{sentenceOf(when, limits)}</span>}
          </span>
        </button>
        <Switch label={tr(value.enabled ? K.ON : K.OFF)} ariaLabel={`${name}: ${tr(K.ENABLED)}`} isCheckedInitially={value.enabled} onToggle={(enabled) => onChange({ enabled })} style={{ minWidth: "5.5rem" }} />
      </div>
      {error && <div role="alert" style={{ color: "#B91900" }}>{tr(K[error])}</div>}
      {isOpen && (
        <div id={`${ruleId}-details`} style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <AlertCard variant="info" label={tr(K.INFO)} style={{ margin: 0, maxWidth: "100%" }} additionalElements={[<div key="info">{tr(K[`INFO_${ruleId}`] || "")}</div>]} />
          <div style={PART}>
            <h3 style={TITLE}>{tr(K.TRIGGER_SEVERITY)}</h3>
            <div style={ROW}>
              <div style={SENTENCE}><Sentence text={when.replace(/[[\]]|\.$/g, "")} field={limitField} /></div>
              <SeveritySelect id={`${ruleId}-severity`} label={`${name}: ${tr(K.TRIGGER_SEVERITY)}`} value={value.severity} severities={choices(value.severity)} onChange={(severity) => onChange({ severity })} tr={tr} />
              <div style={END} />
            </div>
            {levels.map((level, i) => {
              const label = `${name}, ${tr(K.TRIGGER_SEVERITY)} ${i + 1}`;
              return (
                <div key={i} style={ROW}>
                  <div style={SENTENCE}>
                    <span>{tr(K.IF)}</span>
                    <Conditions id={`${ruleId}-level-${i}`} ruleId={ruleId} name={label} when={level.when} onChange={(conditions) => onChange({ levels: replaceAt(levels, i, { when: conditions }) })} tr={tr} />
                  </div>
                  <SeveritySelect id={`${ruleId}-level-${i}-severity`} label={label} value={level.severity} severities={choices(level.severity)} onChange={(severity) => onChange({ levels: replaceAt(levels, i, { severity }) })} tr={tr} />
                  <div style={END}><LinkButton icon="Delete" label={tr(K.DELETE)} name={label} onClick={() => onChange({ levels: removeAt(levels, i) })} /></div>
                </div>
              );
            })}
            {canAddSeverity && <div><LinkButton icon="Add" label={tr(K.ADD_SEVERITY)} name={name} onClick={() => onChange({ levels: [...levels, newLevel(ruleId, value)] })} /></div>}
          </div>
          <div style={PART}>
            <h3 style={TITLE}>{tr(K.NEXT_BEST_ACTION)}</h3>
            <p style={HINT}>{tr(K.ACTION_HELP)}</p>
            {causes.map((cause, i) => {
              const label = `${name}, ${tr(K.IF)} ${i + 1}`;
              return actionRow(
                cause.id,
                <>
                  <span>{tr(K.IF)}</span>
                  <Conditions id={`${ruleId}-${cause.id}`} ruleId={ruleId} name={label} when={cause.when} onChange={(conditions) => onChange({ causes: replaceAt(causes, i, { when: conditions }) })} tr={tr} />
                </>,
                label,
                cause.action,
                (action) => onChange({ causes: replaceAt(causes, i, { action }) }),
                () => onChange({ causes: removeAt(causes, i) })
              );
            })}
            {actionRow("standard", <span>{tr(causes.length ? K.OTHERWISE : K.ALWAYS)}</span>, name, value.action, (action) => onChange({ action }))}
            {parts.causes && <div><LinkButton icon="Add" label={tr(K.ADD_CAUSE)} name={name} onClick={() => onChange({ causes: [...causes, newCause(ruleId, causes)] })} /></div>}
            <p style={HINT}>{tr(K.WORDS)}: {words.map((word) => `{${word}}`).join("  ")}</p>
          </div>
        </div>
      )}
    </Card>
  );
};

const RulesetForm = ({ record, tr }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [form, setForm] = useState(() => toForm(record.data.rules));
  const [errors, setErrors] = useState({});
  const [open, setOpen] = useState({});
  const [isSaving, setIsSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const { rules } = record.data;

  const change = (ruleId, part) => {
    setForm((f) => ({ ...f, [ruleId]: { ...f[ruleId], ...part } }));
    setErrors((e) => ({ ...e, [ruleId]: null }));
  };

  // Back to the campaign, like the other cards. Save stays off until then, so that nothing is saved twice.
  const leave = (message) => {
    setIsSaving(true);
    setToast(message);
    setTimeout(() => navigate(`/${window.contextPath}/employee/campaign/view-details?campaignNumber=${record.data.campaignNumber}&tenantId=${record.tenantId}`), 1500);
  };

  const handleSave = async () => {
    const found = Object.fromEntries(rules.map((r) => [r.ruleId, errorOf(r, form[r.ruleId])]));
    setErrors(found);
    if (Object.values(found).some(Boolean)) {
      setOpen((o) => ({ ...o, ...Object.fromEntries(rules.filter((r) => found[r.ruleId]).map((r) => [r.ruleId, true])) }));
      return setToast({ type: "error", label: tr(K.FIX_ERRORS) });
    }
    const changed = applyForm(record.data, form);
    // The first save makes the campaign's own ruleset, also when the default rules are kept as they are.
    if (record.id && changed === record.data) return leave({ type: "info", label: tr(K.NO_CHANGES) });
    setIsSaving(true);
    try {
      const saved = await saveRuleset(record, changed);
      if (saved) return leave({ type: "success", label: tr(K.SAVED) });
      setToast({ type: "error", label: tr(K.CHANGED_ELSEWHERE) });
    } catch (error) {
      console.error("Severity rulesets were not saved", error);
      setToast({ type: "error", label: tr(K.SAVE_ERROR) });
    }
    setIsSaving(false);
  };

  return (
    <>
      <h1 style={{ margin: 0, fontSize: "2rem", fontWeight: "700", color: "#0B4B66" }}>{tr(K.HEADING)}</h1>
      <AlertCard variant="info" label={tr(K.USE_HEADING)} style={{ margin: "1rem 0 1.5rem", maxWidth: "100%" }} additionalElements={[<div key="intro">{tr(K.INTRO)}</div>]} />
      {rules.map((r) => (
        <RuleCard
          key={r.ruleId}
          rule={r}
          value={form[r.ruleId]}
          error={errors[r.ruleId]}
          isOpen={!!open[r.ruleId]}
          onOpen={() => setOpen((o) => ({ ...o, [r.ruleId]: !o[r.ruleId] }))}
          onChange={(part) => change(r.ruleId, part)}
          tr={tr}
        />
      ))}
      <Footer
        actionFields={[
          <Button key="back" label={t(I18N_KEYS.COMMON.HCM_BACK)} variation="secondary" icon="ArrowBack" onClick={() => navigate(-1)} style={{ marginLeft: "3rem", minWidth: "12.5rem" }} />,
          <Button key="save" label={t(I18N_KEYS.PAGES.HCM_SAVE_CONFIGURATION)} variation="primary" icon="CheckCircle" isSuffix={true} isDisabled={isSaving} onClick={handleSave} style={{ minWidth: "12.5rem" }} />,
        ]}
        maxActionFieldsAllowed={5}
      />
      {toast && <Toast type={toast.type} label={toast.label} onClose={() => setToast(null)} />}
    </>
  );
};

const SeverityRulesets = () => {
  const { t } = useTranslation();
  const params = new URLSearchParams(useLocation().search);
  const campaignNumber = params.get("campaignNumber");
  const tenantId = params.get("tenantId") || Digit.ULBService.getCurrentTenantId();
  const tr = (key) => t(key, { defaultValue: DEFAULTS[key] });
  const { data, isLoading, isError } = useQuery({
    queryKey: ["SEVERITY_RULESET", tenantId, campaignNumber],
    queryFn: () => loadRuleset(tenantId, campaignNumber),
    enabled: !!campaignNumber,
    // Always start from what MDMS has now, and never reload under someone who is typing.
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 1,
  });

  if (isLoading) return <Loader page={true} variant="PageLoader" />;
  return (
    <div className="setup-campaign">
      <div className="container">
        <div className="card-container2">
          {data?.record && !isError ? (
            <RulesetForm key={data.record.data.code} record={data.record} tr={tr} />
          ) : (
            <Card><div role="alert">{tr(isError ? K.LOAD_ERROR : data?.problem || K.NO_CAMPAIGN)} {data?.campaignType}</div></Card>
          )}
        </div>
      </div>
    </div>
  );
};

export default SeverityRulesets;
