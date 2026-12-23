import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Card, HeaderComponent, Button, Footer, TextInput, TextArea, LabelFieldPair, CardLabel, RadioButtons, Loader, Toast } from "@egovernments/digit-ui-components";
import { I18N_KEYS } from "../../../utils/i18nKeyConstants";
import { applyForm, DEFAULT_RULESET, errorOf, fieldsOf, SCHEMA_CODE, SEVERITIES, titleOf, toForm, UNITS } from "../../../utils/severityRulesets";
// English fallbacks until the keys are added to the localisation service.
import DEFAULTS from "../../../../severity-rulesets-i18n-en.json";

const K = I18N_KEYS.SEVERITY_RULESETS;
const LABEL = { fontWeight: "700", width: "40%" };
// Starts at the height of a text input (library min-height is 2.5rem); can be pulled down to read a long action.
const ACTION_FIELD = { height: "2.5rem", resize: "vertical" };

const mdms = (path, body) => {
  const context = window?.globalConfigs?.getConfig("MDMS_V2_CONTEXT_PATH") || "mdms-v2";
  return Digit.CustomService.getResponse({ url: `/${context}/v2/${path}`, body, useCache: false });
};

// The campaign's own ruleset, or the DEFAULT one if it has none yet: the same choice the engine makes.
const loadRuleset = async (tenantId, campaignNumber) => {
  for (const number of [campaignNumber, DEFAULT_RULESET]) {
    const response = await mdms("_search", {
      MdmsCriteria: { tenantId, schemaCode: SCHEMA_CODE, filters: { campaignNumber: number }, isActive: true },
    });
    const found = (response?.mdms || []).filter((m) => m.isActive && m.data?.campaignNumber === number);
    if (found.length > 1) throw new Error(`${found.length} active rulesets for ${number}`);
    if (found.length) return found[0];
  }
  return null;
};

// Saving a campaign that still uses the DEFAULT ruleset gives it its own copy. DEFAULT itself is never changed here.
const saveRuleset = async (tenantId, campaignNumber, record, rules) => {
  const isOwn = record.data.campaignNumber === campaignNumber;
  const response = await mdms(`${isOwn ? "_update" : "_create"}/${SCHEMA_CODE}`, {
    Mdms: isOwn
      ? { ...record, data: { ...record.data, rules } }
      : { tenantId, schemaCode: SCHEMA_CODE, data: { campaignNumber, rules }, isActive: true },
  });
  const saved = response?.mdms?.[0];
  if (!saved) throw new Error("MDMS did not return the saved ruleset");
  return saved;
};

const RulesetForm = ({ loaded, tenantId, campaignNumber, tr }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [record, setRecord] = useState(loaded);
  const [form, setForm] = useState(() => toForm(loaded.data.rules));
  const [errors, setErrors] = useState({});
  const [isSaving, setIsSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const { rules } = record.data;
  // option code is the i18n key so the radio label is translated; severity is the value we keep
  const severityOptions = SEVERITIES.map((severity) => ({ code: K[severity], severity }));

  const change = (ruleId, part) => {
    setForm((f) => ({ ...f, [ruleId]: { ...f[ruleId], ...part } }));
    setErrors((e) => ({ ...e, [ruleId]: null }));
  };

  const handleSave = async () => {
    const found = Object.fromEntries(rules.map((r) => [r.ruleId, errorOf(r, form[r.ruleId])]));
    setErrors(found);
    if (Object.values(found).some(Boolean)) return setToast({ type: "error", label: tr(K.FIX_ERRORS) });
    const changed = applyForm(rules, form);
    if (changed.every((r, i) => r === rules[i])) return setToast({ type: "info", label: tr(K.NO_CHANGES) });
    setIsSaving(true);
    try {
      setRecord(await saveRuleset(tenantId, campaignNumber, record, changed));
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
        return (
          <div key={r.ruleId} style={{ marginBottom: "1.5rem" }}>
            {/* same classes as the cycle-dates card on setup-campaign (key=7) */}
            <Card className="campaign-counter-container">
              <HeaderComponent className="cycle-configuration-heading heading-l">{titleOf(r, value)}</HeaderComponent>
              <LabelFieldPair>
                <CardLabel className="cycleBold" style={LABEL}>{tr(K.TRIGGER_SEVERITY)}</CardLabel>
                {/* fit-content stops the radio group spreading (it is space-between) so the options sit left like the fields */}
                <div style={{ width: "100%" }}>
                  <div style={{ width: "fit-content" }}>
                    <RadioButtons
                      name={`severity-${r.ruleId}`}
                      options={severityOptions}
                      optionsKey="code"
                      selectedOption={severityOptions.find((o) => o.severity === value.severity)}
                      value={K[value.severity]}
                      onSelect={(o) => change(r.ruleId, { severity: o.severity })}
                      t={tr}
                    />
                  </div>
                </div>
              </LabelFieldPair>
              {fieldsOf(r).map(({ name, unit }) => {
                const { label, ...input } = UNITS[unit];
                return (
                  <LabelFieldPair key={name}>
                    <CardLabel className="cycleBold" style={LABEL}>{tr(K[label])}</CardLabel>
                    <div className="date-field-container" style={{ gridTemplateColumns: "10rem", width: "100%" }}>
                      <TextInput
                        {...input}
                        value={value.values[name]}
                        onChange={(e) => change(r.ruleId, { values: { ...value.values, [name]: e.target.value } })}
                      />
                    </div>
                  </LabelFieldPair>
                );
              })}
              <LabelFieldPair>
                <CardLabel className="cycleBold" style={LABEL}>{tr(K.NEXT_BEST_ACTION)}</CardLabel>
                <div className="date-field-container" style={{ gridTemplateColumns: "39.5rem", width: "100%" }}>
                  <TextArea
                    style={ACTION_FIELD}
                    ariaLabel={`${titleOf(r, value)}: ${tr(K.NEXT_BEST_ACTION)}`}
                    value={value.action}
                    onChange={(e) => change(r.ruleId, { action: e.target.value })}
                  />
                </div>
              </LabelFieldPair>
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
          {data ? (
            <RulesetForm key={data.id} loaded={data} tenantId={tenantId} campaignNumber={campaignNumber} tr={tr} />
          ) : (
            <Card><div role="alert">{tr(isError ? K.LOAD_ERROR : K.NO_RULESET)}</div></Card>
          )}
        </div>
      </div>
    </div>
  );
};

export default SeverityRulesets;
