import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Card, HeaderComponent, Button, Footer, TextInput, TextArea, LabelFieldPair, CardLabel, RadioButtons, Toast } from "@egovernments/digit-ui-components";
import { I18N_KEYS } from "../../../utils/i18nKeyConstants";

const K = I18N_KEYS.SEVERITY_RULESETS;
const SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];

// Starting rule set: rules and thresholds are from the mock and not agreed yet.
// Each rule has a value per severity; it starts under its mock severity only, other severities are blank.
// Rules without a number only pick one severity (radio). ponytail: state is local only; wire Save to the API later.
const INITIAL_RULES = [
  { id: "NO_VACCINATIONS", severity: "CRITICAL", inputType: null, value: "" },
  { id: "ZONE_NO_VISITS", severity: "CRITICAL", inputType: null, value: "" },
  { id: "REFUSALS_TODAY", severity: "HIGH", inputType: "number", value: "10" },
  { id: "REFUSALS_TO_DATE", severity: "HIGH", inputType: "number", value: "15" },
  { id: "COVERAGE_BEHIND", severity: "HIGH", inputType: "number", value: "15" },
  { id: "VIAL_WASTAGE", severity: "HIGH", inputType: "number", value: "25" },
  { id: "BLOCKS_NO_VISITS", severity: "HIGH", inputType: "number", value: "4" },
  { id: "MISSED_CHILDREN", severity: "MEDIUM", inputType: "number", value: "30" },
  { id: "LATE_SYNC", severity: "MEDIUM", inputType: "time", value: "17:00" },
  { id: "ENTRY_BURST", severity: "MEDIUM", inputType: "number", value: "4" },
  { id: "OTHER_TEAM_CARRE", severity: "MEDIUM", inputType: null, value: "" },
  { id: "LATE_FIRST_VACCINATION", severity: "LOW", inputType: "time", value: "09:00" },
];

// English fallbacks until the keys are added to the localisation service.
const DEFAULTS = {
  HCM_SEVERITY_HEADING: "Severity rulesets",
  HCM_SEVERITY_TRIGGER_SEVERITY: "Severity",
  HCM_SEVERITY_NEXT_BEST_ACTION: "Next best action",
  HCM_SEVERITY_THRESHOLD_PERCENT: "Threshold (%)",
  HCM_SEVERITY_THRESHOLD_TIME: "Time",
  HCM_SEVERITY_SAVED: "Severity rulesets saved on this page only. The API is not connected yet.",
  HCM_SEVERITY_CRITICAL: "Critical",
  HCM_SEVERITY_HIGH: "High",
  HCM_SEVERITY_MEDIUM: "Medium",
  HCM_SEVERITY_LOW: "Low",
  HCM_SEVERITY_RULE_NO_VACCINATIONS_TRIGGER: "No vaccinations recorded",
  HCM_SEVERITY_RULE_ZONE_NO_VISITS_TRIGGER: "Whole planned zone with no visits",
  HCM_SEVERITY_RULE_REFUSALS_TODAY_TRIGGER: "Refusals today: at least (%)",
  HCM_SEVERITY_RULE_REFUSALS_TO_DATE_TRIGGER: "Refusals to date: at least (%)",
  HCM_SEVERITY_RULE_COVERAGE_BEHIND_TRIGGER: "Coverage behind plan: more than (% points)",
  HCM_SEVERITY_RULE_VIAL_WASTAGE_TRIGGER: "Implied vial wastage: above (%)",
  HCM_SEVERITY_RULE_BLOCKS_NO_VISITS_TRIGGER: "Planned blocks with no visits: at least (%)",
  HCM_SEVERITY_RULE_MISSED_CHILDREN_TRIGGER: "Missed children outstanding: at least (%)",
  HCM_SEVERITY_RULE_LATE_SYNC_TRIGGER: "All records synced: after (time)",
  HCM_SEVERITY_RULE_ENTRY_BURST_TRIGGER: "Entries in one minute: at least (%)",
  HCM_SEVERITY_RULE_OTHER_TEAM_CARRE_TRIGGER: "Records inside another team's carré",
  HCM_SEVERITY_RULE_LATE_FIRST_VACCINATION_TRIGGER: "First vaccination: after (time)",
};

// Threshold rules: a value per severity. Rules without a number: just the one severity they belong to.
// Field widths: a percentage/time is short, the action is free text. Container is the same grid class the cycle dates use.
const THRESHOLD_COL = "10rem";
const ACTION_COL = "28rem"; // 10 + 1.5 gap + 28 = 39.5rem, same span as the radio cards below
const gridStyle = (cols) => ({ gridTemplateColumns: cols, width: "100%" });
// Single-line text area at the same height as a text input (library min-height is 2.5rem).
const SINGLE_LINE = { height: "2.5rem", resize: "none" };

const toValues = (r) => (r.inputType ? Object.fromEntries(SEVERITIES.map((sev) => [sev, sev === r.severity ? r.value : ""])) : null);
// Next best action text, configured in the UI: per severity for threshold rules, one text for radio rules.
const toActions = (r) => (r.inputType ? Object.fromEntries(SEVERITIES.map((sev) => [sev, ""])) : "");

const SeverityRulesets = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [rules, setRules] = useState(() => INITIAL_RULES.map((r) => ({ ...r, values: toValues(r), actions: toActions(r) })));
  const [toast, setToast] = useState(null);
  const tr = (key) => t(key, { defaultValue: DEFAULTS[key] });
  const setValue = (id, sev, v) => setRules((rs) => rs.map((r) => (r.id === id ? { ...r, values: { ...r.values, [sev]: v } } : r)));
  const setAction = (id, sev, v) =>
    setRules((rs) => rs.map((r) => (r.id === id ? { ...r, actions: sev ? { ...r.actions, [sev]: v } : v } : r)));
  const setSeverity = (id, severity) => setRules((rs) => rs.map((r) => (r.id === id ? { ...r, severity } : r)));
  // option code is the i18n key so the radio label is translated; severity is the value we keep
  const severityOptions = SEVERITIES.map((severity) => ({ code: K[severity], severity }));

  const handleSave = () => {
    // payload shape for the API later: [{ id, severity, action } | { id, values: { CRITICAL.. }, actions: { CRITICAL.. } }]
    console.info("severity rulesets", rules.map((r) => (r.inputType ? { id: r.id, values: r.values, actions: r.actions } : { id: r.id, severity: r.severity, action: r.actions })));
    setToast(tr(K.SAVED));
  };

  return (
    <div className="setup-campaign">
      <div className="container">
        <div className="card-container2">
          {rules.map((r) => (
            <div key={r.id} style={{ marginBottom: "1.5rem" }}>
              {/* same classes as the cycle-dates card on setup-campaign (key=7) */}
              <Card className="campaign-counter-container">
                <HeaderComponent className="cycle-configuration-heading heading-l">
                  {tr(K[`RULE_${r.id}_TRIGGER`])}
                </HeaderComponent>
                {r.inputType ? (
                  <>
                    <LabelFieldPair>
                      <CardLabel style={{ width: "40%" }} />
                      <div className="date-field-container" style={gridStyle(`${THRESHOLD_COL} ${ACTION_COL}`)}>
                        <CardLabel className="cycleBold" style={{ fontWeight: "700", margin: 0, whiteSpace: "nowrap" }}>
                          {tr(r.inputType === "time" ? K.THRESHOLD_TIME : K.THRESHOLD_PERCENT)}
                        </CardLabel>
                        <CardLabel className="cycleBold" style={{ fontWeight: "700", margin: 0 }}>{tr(K.NEXT_BEST_ACTION)}</CardLabel>
                      </div>
                    </LabelFieldPair>
                    {SEVERITIES.map((sev) => (
                      <LabelFieldPair key={sev}>
                        <CardLabel className="cycleBold" style={{ fontWeight: "700", width: "40%" }}>{tr(K[sev])}</CardLabel>
                        <div className="date-field-container" style={gridStyle(`${THRESHOLD_COL} ${ACTION_COL}`)}>
                          <TextInput
                            type={r.inputType}
                            min={r.inputType === "number" ? 0 : undefined}
                            max={r.inputType === "number" ? 100 : undefined}
                            value={r.values[sev]}
                            onChange={(e) => setValue(r.id, sev, e.target.value)}
                          />
                          <TextArea
                            style={SINGLE_LINE}
                            ariaLabel={`${tr(K[sev])} ${tr(K.NEXT_BEST_ACTION)}`}
                            value={r.actions[sev]}
                            onChange={(e) => setAction(r.id, sev, e.target.value)}
                          />
                        </div>
                      </LabelFieldPair>
                    ))}
                  </>
                ) : (
                  <>
                    <LabelFieldPair>
                      <CardLabel className="cycleBold" style={{ fontWeight: "700", width: "40%" }}>{tr(K.TRIGGER_SEVERITY)}</CardLabel>
                      {/* outer width 100% makes the label shrink to 476px like the number cards, so the fields start at the same x;
                          fit-content stops the radio group spreading (it is space-between) so the options sit left like the text area */}
                      <div style={{ width: "100%" }}>
                        <div style={{ width: "fit-content" }}>
                          <RadioButtons
                            options={severityOptions}
                            optionsKey="code"
                            selectedOption={severityOptions.find((o) => o.severity === r.severity)}
                            value={K[r.severity]}
                            onSelect={(o) => setSeverity(r.id, o.severity)}
                            t={tr}
                          />
                        </div>
                      </div>
                    </LabelFieldPair>
                    <LabelFieldPair>
                      <CardLabel className="cycleBold" style={{ fontWeight: "700", width: "40%" }}>{tr(K.NEXT_BEST_ACTION)}</CardLabel>
                      <div className="date-field-container" style={gridStyle("39.5rem")}>
                        <TextArea
                          style={SINGLE_LINE}
                          ariaLabel={tr(K.NEXT_BEST_ACTION)}
                          value={r.actions}
                          onChange={(e) => setAction(r.id, null, e.target.value)}
                        />
                      </div>
                    </LabelFieldPair>
                  </>
                )}
              </Card>
            </div>
          ))}
        </div>
      </div>
      <Footer
        actionFields={[
          <Button key="back" label={t(I18N_KEYS.COMMON.HCM_BACK)} variation="secondary" icon="ArrowBack" onClick={() => navigate(-1)} style={{ marginLeft: "3rem", minWidth: "12.5rem" }} />,
          <Button key="save" label={t(I18N_KEYS.PAGES.HCM_SAVE_CONFIGURATION)} variation="primary" icon="CheckCircle" isSuffix={true} onClick={handleSave} style={{ minWidth: "12.5rem" }} />,
        ]}
        maxActionFieldsAllowed={5}
      />
      {toast && <Toast type="info" label={toast} onClose={() => setToast(null)} />}
    </div>
  );
};

export default SeverityRulesets;
