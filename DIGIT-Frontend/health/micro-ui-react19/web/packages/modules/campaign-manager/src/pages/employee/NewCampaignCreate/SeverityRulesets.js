import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Card, HeaderComponent, Button, Footer, TextInput, TextArea, LabelFieldPair, CardLabel, RadioButtons, Switch, Loader, Toast } from "@egovernments/digit-ui-components";
import { I18N_KEYS } from "../../../utils/i18nKeyConstants";
import { loadRuleset, saveRuleset } from "../../../utils/severityRulesetApi";
import { applyForm, errorOf, LIMITS, limitsOf, plansOf, SEVERITIES, toForm } from "../../../utils/severityRulesets";
// English fallbacks until the keys are added to the localisation service.
import DEFAULTS from "../../../../severity-rulesets-i18n-en.json";

const K = I18N_KEYS.SEVERITY_RULESETS;
const LABEL = { fontWeight: "700", width: "40%" };
// Starts at the height of a text input (library min-height is 2.5rem); can be pulled down to read a long action.
const ACTION_FIELD = { height: "2.5rem", resize: "vertical" };

const RulesetForm = ({ loaded, tr }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [record, setRecord] = useState(loaded);
  const [form, setForm] = useState(() => toForm(loaded.data.rules));
  const [errors, setErrors] = useState({});
  const [isSaving, setIsSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const { rules } = record.data;
  // option code is the i18n key so the radio label is translated; severity is the value we keep
  const severityOptions = SEVERITIES.map((severity) => ({ code: K[severity.toUpperCase()], severity }));

  const change = (ruleId, part) => {
    setForm((f) => ({ ...f, [ruleId]: { ...f[ruleId], ...part } }));
    setErrors((e) => ({ ...e, [ruleId]: null }));
  };

  const handleSave = async () => {
    const found = Object.fromEntries(rules.map((r) => [r.ruleId, errorOf(r, form[r.ruleId])]));
    setErrors(found);
    if (Object.values(found).some(Boolean)) return setToast({ type: "error", label: tr(K.FIX_ERRORS) });
    const changed = applyForm(record.data, form);
    // The first save makes the campaign's own ruleset, also when the default rules are kept as they are.
    if (record.id && changed === record.data) return setToast({ type: "info", label: tr(K.NO_CHANGES) });
    setIsSaving(true);
    try {
      const saved = await saveRuleset(record, changed);
      if (!saved) return setToast({ type: "error", label: tr(K.CHANGED_ELSEWHERE) });
      setRecord(saved);
      setToast({ type: "success", label: tr(K.SAVED) });
    } catch (error) {
      console.error("Severity rulesets were not saved", error);
      setToast({ type: "error", label: tr(K.SAVE_ERROR) });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      {rules.map((r) => {
        const value = form[r.ruleId];
        const name = r.name || r.ruleId;
        const otherSeverities = SEVERITIES.filter((severity) => r.levels?.some((level) => level.severity === severity));
        return (
          <div key={r.ruleId} style={{ marginBottom: "1.5rem" }}>
            {/* same classes as the cycle-dates card on setup-campaign (key=7) */}
            <Card className="campaign-counter-container">
              <HeaderComponent className="cycle-configuration-heading heading-l">{name}</HeaderComponent>
              <Switch label={tr(K.ENABLED)} ariaLabel={`${name}: ${tr(K.ENABLED)}`} isLabelFirst={true} isCheckedInitially={value.enabled} onToggle={(enabled) => change(r.ruleId, { enabled })} />
              <LabelFieldPair>
                <CardLabel className="cycleBold" style={LABEL}>{tr(K.TRIGGER_SEVERITY)}</CardLabel>
                {/* fit-content stops the radio group spreading (it is space-between) so the options sit left like the fields */}
                <div style={{ width: "100%" }}>
                  <div style={{ width: "fit-content" }}>
                    <RadioButtons
                      name={`severity-${r.ruleId}`}
                      label={`${name}: ${tr(K.TRIGGER_SEVERITY)}`}
                      options={severityOptions}
                      optionsKey="code"
                      selectedOption={severityOptions.find((o) => o.severity === value.severity)}
                      value={K[value.severity.toUpperCase()]}
                      onSelect={(o) => change(r.ruleId, { severity: o.severity })}
                      t={tr}
                    />
                  </div>
                  {otherSeverities.length > 0 && <div>{tr(K.CAN_BECOME)} {otherSeverities.map((severity) => tr(K[severity.toUpperCase()])).join(", ")}</div>}
                </div>
              </LabelFieldPair>
              {limitsOf(r).map((limit) => {
                const { scale, ...input } = LIMITS[limit];
                return (
                  <LabelFieldPair key={limit}>
                    <CardLabel className="cycleBold" style={LABEL}>{tr(K[limit.toUpperCase()])}</CardLabel>
                    <div className="date-field-container" style={{ gridTemplateColumns: "10rem", width: "100%" }}>
                      <TextInput
                        {...input}
                        id={`${r.ruleId}-${limit}`}
                        ariaLabel={`${name}: ${tr(K[limit.toUpperCase()])}`}
                        value={value.limits[limit]}
                        onChange={(e) => change(r.ruleId, { limits: { ...value.limits, [limit]: e.target.value } })}
                      />
                    </div>
                  </LabelFieldPair>
                );
              })}
              {plansOf(r).map(({ id }, i) => (
                <LabelFieldPair key={id}>
                  <CardLabel className="cycleBold" style={LABEL}>{i ? `${tr(K.ACTION_FOR_CAUSE)}: ${id.replace(/-/g, " ")}` : tr(K.NEXT_BEST_ACTION)}</CardLabel>
                  <div className="date-field-container" style={{ gridTemplateColumns: "39.5rem", width: "100%" }}>
                    <TextArea
                      style={ACTION_FIELD}
                      id={`${r.ruleId}-action-${id}`}
                      ariaLabel={`${name}: ${tr(K.NEXT_BEST_ACTION)}${i ? ` (${id})` : ""}`}
                      value={value.actions[id]}
                      onChange={(e) => change(r.ruleId, { actions: { ...value.actions, [id]: e.target.value } })}
                    />
                  </div>
                </LabelFieldPair>
              ))}
              {errors[r.ruleId] && <div role="alert" style={{ color: "#B91900" }}>{tr(K[errors[r.ruleId]])}</div>}
            </Card>
          </div>
        );
      })}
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
            <RulesetForm key={data.record.data.code} loaded={data.record} tr={tr} />
          ) : (
            <Card><div role="alert">{tr(isError ? K.LOAD_ERROR : data?.problem || K.NO_CAMPAIGN)} {data?.campaignType}</div></Card>
          )}
        </div>
      </div>
    </div>
  );
};

export default SeverityRulesets;
