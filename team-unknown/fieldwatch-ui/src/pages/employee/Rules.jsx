// Rules: change them without code (rule design: one runner, rules as data).
// A rule is a signal that measures, its params, and `when` conditions that
// must all hold. Only a campaign manager changes a rule, and not while the
// campaign runs (useRuleRights). A change is saved as a DRAFT version, and runs
// only once they switch it on. Flags already raised keep the version that
// raised them.
// The page is one line per rule; details, versions and the editor open on demand.
// Who can only read it gets the rules by subject, each with its harmless reason (RuleGuide).
//   POST /fieldwatch/rule/v1/_search, /signal/v1/_search, /rule/v1/_create,
//   /rule/v1/_preview and /rule/v1/_update (ACTIVATE, PAUSE, REJECT).

import { useState } from "react";
import { AiTag, Button, Card, ErrorState, Field, Loader, Modal, Notice, SeverityTag, useToast } from "../../components/ui.jsx";
import { useSession } from "../../components/Shell.jsx";
import {
  isMissing, useCreateRule, useDecideRule, useDraftRule, useMetrics, usePreviewRule, useRuleDrafts, useRuleRights, useRuleVersions, useRules, useSignals,
} from "../../hooks/fieldwatch/index.js";
import { CHECKS, METRIC_LABELS, OPS, PARAM_LABELS, REASONS, RULE_INFO, RULE_STATUS, SEVERITY } from "../../utils/constants.js";
import { conditionText, formatDateTime, formatPct, paramList, paramValue, plural, ruleChanges, ruleSentence, sameCondition, subjectText } from "../../utils/format.js";
import { FIELD_CODES, isCode } from "../../services/errors.js";
import { MOCK_PROFILE } from "../../services/http.js";

/** A function from a metric's name to its unit, from the signal catalog. */
const unitsOf = (signals) => {
  const units = Object.fromEntries((signals || []).flatMap((s) => (s.metrics || []).map((m) => [m.name, m.unit])));
  return (metric) => units[metric] || "";
};

/** "Rule.when[0].limit" to "when[0].limit", "Rule.params.window_minutes" to "params.window_minutes". */
const ruleField = (param) => String(param).replace(/^Rule\./, "");

/** What the rule would have done on the loaded campaign day. */
function PreviewTiles({ preview }) {
  if (!preview) return null;
  return (
    <div className="fw-preview" aria-live="polite">
      <div>
        <b className="fw-num">{preview.flagsNow} → {preview.flagsWithThisRule}</b>
        flags on the whole campaign day
      </div>
      <div>
        <b className="fw-num">{preview.dismissedThatWouldGo}</b>
        false alarms avoided
      </div>
      <div>
        <b className="fw-num">{preview.confirmedThatWouldBeLost}</b>
        confirmed problems missed
      </div>
    </div>
  );
}

/** One number for a param or a condition's limit, checked against the signal's range. */
function rangeError(value, spec) {
  if (value === "" || value == null) return "Enter a number.";
  const n = Number(value);
  if (!Number.isFinite(n)) return "Enter a number.";
  if (spec?.type === "INTEGER" && !Number.isInteger(n)) return "Enter a whole number.";
  if (spec?.min != null && n < spec.min) return `At least ${spec.min}.`;
  if (spec?.max != null && n > spec.max) return `At most ${spec.max}.`;
  return null;
}

/**
 * The dialog to change one rule: its limits, its settings and its severity,
 * with a required reason. Saves a DRAFT based on the version that runs; a
 * campaign manager switches it on under "Waiting for you".
 */
function RuleEditor({ rule, signal, preset, unitOf, onDone }) {
  const toast = useToast();
  const save = useCreateRule();
  const previewer = usePreviewRule();
  const start = preset || rule;
  const [params, setParams] = useState(() => ({ ...rule.params, ...(start.params || {}) }));
  const [limits, setLimits] = useState(() => rule.when.map((c) => start.when?.find((x) => sameCondition(x, c))?.limit ?? c.limit));
  const [severity, setSeverity] = useState(start.severity || rule.severity);
  const [reason, setReason] = useState(preset?.reason || "");
  const [errors, setErrors] = useState({});
  const [general, setGeneral] = useState(null);

  const paramSpecs = signal.params.filter((p) => p.name in params);
  const metricSpec = (metric) => signal.metrics.find((m) => m.name === metric);

  const build = () => ({
    id: rule.id,
    tenantId: rule.tenantId,
    signal: rule.signal,
    params: Object.fromEntries(Object.entries(params).map(([k, v]) => {
      const spec = signal.params.find((p) => p.name === k);
      if (!spec) return [k, v];
      return [k, spec.type === "BOOLEAN" ? !!v : Number(v)];
    })),
    when: rule.when.map((c, i) => ({ ...c, limit: Number(limits[i]) })),
    skipWhen: rule.skipWhen || [],
    severity,
    title: rule.title,
    explanation: rule.explanation,
    innocentReason: rule.innocentReason,
    reason: reason.trim(),
    basedOnVersion: rule.version,
  });

  const check = () => {
    const found = {};
    for (const spec of paramSpecs) {
      if (spec.type === "BOOLEAN") continue;
      const e = rangeError(params[spec.name], spec);
      if (e) found[`params.${spec.name}`] = e;
    }
    rule.when.forEach((c, i) => {
      const e = rangeError(limits[i], metricSpec(c.metric));
      if (e) found[`when[${i}].limit`] = e;
    });
    return found;
  };

  const draft = build();
  const nothingChanged = ruleChanges(draft, rule).length === 0;

  const showError = (err) => {
    if (isCode(err, ...FIELD_CODES) && err.fields?.length) {
      setErrors(Object.fromEntries(err.fields.map((f) => [ruleField(f), err.message])));
    }
    setGeneral({ tone: isCode(err, "MISMATCHED_ROW_VERSION") ? "warn" : "error", text: err.message });
  };

  const runPreview = () => {
    const found = check();
    setErrors(found);
    setGeneral(null);
    if (Object.keys(found).length) return;
    previewer.mutate(draft, { onError: showError });
  };

  const submit = (e) => {
    e.preventDefault();
    setGeneral(null);
    const found = check();
    if (!draft.reason) found.reason = "Say why you change this rule.";
    setErrors(found);
    if (Object.keys(found).length) return;
    save.mutate(draft, {
      onSuccess: () => {
        toast("Saved. The change runs once you switch it on under “Waiting for you”.", "success");
        onDone();
      },
      onError: showError,
    });
  };

  const touched = (key) => {
    setErrors((x) => ({ ...x, [key]: undefined }));
    previewer.reset();
  };

  return (
    <Modal
      title={rule.title}
      description={preset ? "Filled in from the suggestion. Check the numbers before saving." : undefined}
      onClose={() => !save.isPending && onDone()}
      footer={
        <>
          <Button label="Cancel" onClick={onDone} disabled={save.isPending} />
          <Button label={previewer.isPending ? "Checking…" : "See the effect"} onClick={runPreview} disabled={previewer.isPending} />
          <Button variation="primary" type="submit" form="fw-rule-form" label={save.isPending ? "Saving…" : "Save change"} disabled={save.isPending || nothingChanged} />
        </>
      }
    >
    <form id="fw-rule-form" className="fw-editor" onSubmit={submit} noValidate>
      {general && <Notice tone={general.tone}>{general.text}</Notice>}
      <div className="row">
        {rule.when.map((c, i) => {
          const spec = metricSpec(c.metric);
          const unit = unitOf(c.metric);
          return (
            <Field
              key={`when-${c.metric}-${c.subject || ""}`}
              label={`${METRIC_LABELS[c.metric] || c.metric}${subjectText(c)}, ${OPS[c.op] || c.op}`}
              hint={`${spec?.min ?? "–"} to ${spec?.max ?? "–"}${unit ? ` ${unit}` : ""}, now ${c.limit}`}
              error={errors[`when[${i}].limit`]}
              required
            >
              {(p) => (
                <input
                  {...p}
                  className="fw-input fw-num"
                  type="number"
                  min={spec?.min}
                  max={spec?.max}
                  step="any"
                  value={limits[i]}
                  onChange={(e) => {
                    const v = e.target.value;
                    setLimits((l) => l.map((x, j) => (j === i ? v : x)));
                    touched(`when[${i}].limit`);
                  }}
                />
              )}
            </Field>
          );
        })}
        {paramSpecs.map((spec) => {
          const label = PARAM_LABELS[spec.name]?.label || spec.name;
          const unit = PARAM_LABELS[spec.name]?.unit || "";
          const key = `params.${spec.name}`;
          if (spec.type === "BOOLEAN") {
            return (
              <label key={key} className="fw-check">
                <input
                  type="checkbox"
                  checked={!!params[spec.name]}
                  onChange={(e) => {
                    setParams((v) => ({ ...v, [spec.name]: e.target.checked }));
                    touched(key);
                  }}
                />
                {label}
              </label>
            );
          }
          return (
            <Field key={key} label={label} hint={`${spec.min} to ${spec.max}${unit ? ` ${unit}` : ""}, now ${rule.params[spec.name]}`} error={errors[key]} required>
              {(p) => (
                <input
                  {...p}
                  className="fw-input fw-num"
                  type="number"
                  min={spec.min}
                  max={spec.max}
                  step={spec.type === "INTEGER" ? 1 : "any"}
                  value={params[spec.name]}
                  onChange={(e) => {
                    setParams((v) => ({ ...v, [spec.name]: e.target.value }));
                    touched(key);
                  }}
                />
              )}
            </Field>
          );
        })}
        <Field label="Severity" hint="Sets how fast people are alerted" error={errors.severity} required>
          {(p) => (
            <select
              {...p}
              className="fw-select"
              value={severity}
              onChange={(e) => {
                setSeverity(e.target.value);
                touched("severity");
              }}
            >
              {Object.entries(SEVERITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          )}
        </Field>
      </div>
      <Field label="Why this change" required error={errors.reason}>
        {(p) => (
          <textarea
            {...p}
            className="fw-textarea"
            value={reason}
            maxLength={500}
            onChange={(e) => {
              setReason(e.target.value);
              setErrors((x) => ({ ...x, reason: undefined }));
            }}
          />
        )}
      </Field>
      <PreviewTiles preview={previewer.data} />
    </form>
    </Modal>
  );
}

const DECISIONS = {
  ACTIVATE_DRAFT: {
    title: "Switch this change on?", description: "The whole campaign day is checked again, so it can raise flags for work already recorded. Flags already raised stay as they are.",
    button: "Switch on", missing: "Say why you switch this change on.", done: "The change runs now.",
  },
  ACTIVATE: {
    title: "Switch this rule on?", description: "The whole campaign day is checked again, so it can raise flags for work already recorded.",
    button: "Switch on", missing: "Say why you switch this rule on.", done: "The rule runs again.",
  },
  PAUSE: {
    title: "Pause this rule?", description: "It raises no new flags until you switch it on again. Its open flags stay.",
    button: "Pause", missing: "Say why you pause this rule.", done: "The rule is paused.",
  },
  REJECT: {
    title: "Reject this change?", description: "The rule stays as it is.",
    button: "Reject", missing: "Say why you reject this change.", done: "Rejected. The rule is unchanged.",
  },
};

/** Asks for the required comment, then sends ACTIVATE, PAUSE or REJECT for one version. */
function DecideDialog({ version, action, onClose }) {
  const decide = useDecideRule();
  const toast = useToast();
  const [comments, setComments] = useState("");
  const [error, setError] = useState();
  const [general, setGeneral] = useState(null);
  const kind = DECISIONS[action === "ACTIVATE" && version.status === "DRAFT" ? "ACTIVATE_DRAFT" : action];
  const confirm = () => {
    setGeneral(null);
    if (!comments.trim()) {
      setError(kind.missing);
      return;
    }
    decide.mutate(
      { rule: { id: version.id, version: version.version }, action, comments: comments.trim() },
      {
        onSuccess: () => {
          toast(kind.done, "success");
          onClose();
        },
        onError: (e) => {
          if (isCode(e, ...FIELD_CODES) && e.fields?.some((f) => /comments$/.test(f))) setError(e.message);
          else setGeneral(e.message);
        },
      },
    );
  };
  return (
    <Modal
      title={kind.title}
      description={<><b>{version.title}</b><br />{kind.description}</>}
      onClose={() => !decide.isPending && onClose()}
      footer={
        <>
          <Button label="Cancel" onClick={onClose} disabled={decide.isPending} />
          <Button variation="primary" label={decide.isPending ? "Saving…" : kind.button} onClick={confirm} disabled={decide.isPending} />
        </>
      }
    >
      {general && <Notice tone="warn">{general}</Notice>}
      <Field label="Why" required error={error}>
        {(p) => (
          <textarea
            {...p}
            className="fw-textarea"
            maxLength={500}
            value={comments}
            onChange={(e) => {
              setComments(e.target.value);
              setError(undefined);
            }}
          />
        )}
      </Field>
    </Modal>
  );
}

function VersionHistory({ ruleId, title, unitOf, tz }) {
  const { data, isLoading, error, refetch } = useRuleVersions(ruleId);
  if (isLoading) return <Loader label="Loading changes" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  if (!data) return <p className="fw-small fw-muted">The engine does not list earlier changes yet.</p>;
  return (
    <div className="fw-table-wrap fw-mt">
      <table className="fw-table">
        <caption className="fw-sr">Changes to {title}</caption>
        <thead>
          <tr><th>Status</th><th>Values</th><th>Proposed</th><th>Decided</th></tr>
        </thead>
        <tbody>
          {data.map((v) => {
            const live = v.status === "ACTIVE" || v.status === "PAUSED";
            const values = [...(v.when || []).map((c) => conditionText(c, unitOf(c.metric))), ...paramList(v.params).map((p) => `${p.label} ${paramValue(p)}`)];
            return (
              <tr key={v.version} className={live ? "live" : ""}>
                <td className="fw-small">{RULE_STATUS[v.status]?.label || v.status}</td>
                <td className="fw-num fw-small">
                  {values.join("; ") || "–"}
                  {v.severity && <> · <SeverityTag severity={v.severity} /></>}
                </td>
                <td className="fw-small">
                  {v.proposedBy === "AI" ? <AiTag /> : "A person"}
                  {v.reason && <div>{v.reason}</div>}
                </td>
                <td className="fw-small">
                  {v.decidedBy ? v.decidedByLabel || v.decidedBy : "–"}
                  {v.decidedBy && v.decidedAt != null && <div className="fw-muted">{formatDateTime(v.decidedAt, tz)}</div>}
                  {v.decisionComments && <div>“{v.decisionComments}”</div>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Everything about a rule that is not needed to use it. Opens under its line. `inGuide` leaves out what that line already shows. */
function RuleDetails({ rule, stats, unitOf, tz, inGuide }) {
  const reasons = Object.entries(stats?.dismissReasons || {}).filter(([, n]) => n > 0);
  const skips = rule.skipWhen?.length || 0;
  const facts = [
    ...paramList(rule.params).map((p) => [p.label, paramValue(p)]),
    skips > 0 && ["Not flagged", `In ${plural(skips, "case")} with a known reason`],
    !inGuide && ["Innocent reason shown", rule.innocentReason],
    !inGuide && stats?.flags > 0 && ["Flags so far", `${stats.open ?? 0} open, ${stats.closed ?? 0} closed, ${stats.dismissed ?? 0} dismissed`],
    reasons.length > 0 && ["Dismissed because", reasons.map(([k, n]) => `${REASONS[k] || k} ×${n}`).join(", ")],
  ].filter(Boolean);
  return (
    <div className="fw-rule-more">
      <dl className="fw-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <h4>Changes so far</h4>
      <VersionHistory ruleId={rule.id} title={rule.title} unitOf={unitOf} tz={tz} />
    </div>
  );
}

/** One line per rule: when it flags, how it does, whether it runs. */
function RuleItem({ rule, signal, signalsKnown, stats, canEdit, unitOf, onEdit, onDecide, tz }) {
  const [open, setOpen] = useState(false);
  const on = rule.status !== "PAUSED";
  // Without a signal the engine has nothing to measure, so the rule can only be paused.
  const canSwitch = canEdit && (on || !!signal);
  return (
    <li className={`fw-rule ${on ? "" : "off"}`}>
      <div className="fw-rule-line">
        <div className="what">
          <h3 id={`r-${rule.id}`}>{rule.title}</h3>
          <p>{ruleSentence(rule, unitOf)}</p>
        </div>
        <SeverityTag severity={rule.severity} />
        <div className="count">
          {stats && <><b className="fw-num">{plural(stats.flags ?? 0, "flag")}</b>{stats.dismissed > 0 && <small>{formatPct(stats.dismissalRate)} false alarms</small>}</>}
        </div>
        {canSwitch ? (
          <button type="button" role="switch" className="fw-switch" aria-checked={on} aria-label={`Run rule: ${rule.title}`} onClick={() => onDecide(rule, on ? "PAUSE" : "ACTIVATE")}>
            <span className="knob" aria-hidden="true" />
            {on ? "On" : "Off"}
          </button>
        ) : (
          <span className="fw-small state">{on ? "On" : "Off"}</span>
        )}
        <div className="acts">
          {canEdit && signal && <Button size="small" label="Change" aria-label={`Change rule: ${rule.title}`} onClick={() => onEdit(rule)} />}
          {canEdit && !signal && signalsKnown && <span className="fw-small fw-muted">Not available yet</span>}
        </div>
        <button type="button" className="fw-rule-toggle" aria-expanded={open} aria-label={`Details: ${rule.title}`} onClick={() => setOpen((v) => !v)}>
          <span aria-hidden="true">▾</span>
        </button>
      </div>
      {open && <RuleDetails rule={rule} stats={stats} unitOf={unitOf} tz={tz} />}
    </li>
  );
}

const SUBJECTS = [
  { key: "visits", title: "Visits and deliveries", checks: ["delivery_rate", "outside_area", "outside_hours", "coverage_gap", "one_spot"], icon: "M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11zM12 12.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z" },
  { key: "stock", title: "Medicine stock", checks: ["load_mismatch", "unconfirmed_shipment", "store_count"], icon: "M4 8l8-4.5L20 8v8.5L12 21l-8-4.5zM4 8l8 4.5L20 8M12 12.5V21" },
  { key: "records", title: "Children and records", checks: ["duplicate_beneficiary", "age_change", "late_sync"], icon: "M6.5 3.5h7.5L18.5 8v12.5h-12zM13.5 3.5V8.5h5M9.5 12.5h6M9.5 16.5h6" },
  { key: "other", title: "Other checks", icon: "M4.5 7.5h9M18 7.5h1.5M4.5 16.5H6M10.5 16.5h9M15.75 9.75a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5zM8.25 18.75a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5z" },
];
const subjectOf = (rule) => SUBJECTS.find((s) => s.checks?.includes(RULE_INFO[rule.id]?.check))?.key || "other";
const SEVERITY_ORDER = Object.keys(SEVERITY);
const bySeverity = (a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity);

/** A rule for reading. The whole line opens its details. */
function GuideItem({ rule, stats, known, unitOf, tz }) {
  const [open, setOpen] = useState(false);
  const on = rule.status !== "PAUSED";
  const split = [["open", "open"], ["closed", "closed"], ["dismissed", "dismissed"]].filter(([key]) => stats?.[key] > 0).map(([key, label]) => `${stats[key]} ${label}`);
  return (
    <li className={`fw-guide-rule ${on ? rule.severity : "off"}`}>
      <div className="line">
        <div>
          <h3>{rule.title}{!on && <> <span className="fw-tag readonly">Switched off</span></>}</h3>
          <p>{ruleSentence(rule, unitOf)}</p>
        </div>
        <p className="harmless"><span>Possible harmless reason: </span>{rule.innocentReason || "–"}</p>
        <SeverityTag severity={rule.severity} />
        <div className="count">
          {stats?.flags > 0 ? <><b className="fw-num">{plural(stats.flags, "flag")}</b><small>{split.join(", ")}</small></> : known && <span className="fw-muted">No flags</span>}
        </div>
        <button type="button" aria-expanded={open} aria-label={`Details: ${rule.title}`} onClick={() => setOpen((v) => !v)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
        </button>
      </div>
      {open && <RuleDetails rule={rule} stats={stats} unitOf={unitOf} tz={tz} inGuide />}
    </li>
  );
}

/** The rules for people who only read them: by subject, the most severe first and those switched off last. */
function RuleGuide({ rules, statsOf, known, unitOf, tz }) {
  return SUBJECTS.map((s) => {
    const mine = rules.filter((r) => subjectOf(r) === s.key).sort((a, b) => (a.status === "PAUSED") - (b.status === "PAUSED") || bySeverity(a, b));
    return mine.length > 0 && (
      <section key={s.key} className={`fw-card fw-flush fw-guide ${s.key}`} aria-labelledby={`guide-${s.key}`}>
        <div className="head">
          <h2 id={`guide-${s.key}`}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={s.icon} /></svg>
            {s.title}
          </h2>
          <span aria-hidden="true">Possible harmless reason</span>
          <span aria-hidden="true">Severity</span>
          <span aria-hidden="true">In your areas</span>
        </div>
        <ul>
          {mine.map((r) => <GuideItem key={r.id} rule={r} stats={statsOf(r.id)} known={known} unitOf={unitOf} tz={tz} />)}
        </ul>
      </section>
    );
  });
}

/** Changes waiting for a campaign manager. Nothing waiting, nothing shown. Exported for its tests. */
export function RuleDrafts({ canEdit, rules = [], unitOf = () => "", onEdit }) {
  const { data, error, refetch } = useRuleDrafts();
  const [deciding, setDeciding] = useState(null); // { version, action }
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const drafts = (data || []).filter((d) => d.status === "DRAFT");
  if (!drafts.length) return null;
  return (
    <Card className="fw-waiting" aria-labelledby="drafts-h">
      <h2 id="drafts-h" className="fw-section-title">{canEdit ? "Waiting for you" : "Changes waiting"}</h2>
      {drafts.map((d) => {
        const current = rules.find((r) => r.id === d.id);
        const changes = ruleChanges(d, current, unitOf);
        const stale = current && d.basedOnVersion != null && d.basedOnVersion !== current.version;
        return (
          <div key={`${d.id}-${d.version}`} className="fw-draft">
            <div className="what">
              <h3>{d.title} {d.proposedBy === "AI" && <AiTag />}</h3>
              {(changes.length ? changes : [current ? "No change from the rule that runs." : "A new rule."]).map((c) => <p key={c} className="change fw-num">{c}</p>)}
              {d.reason && <p className="fw-small fw-muted">{d.reason}</p>}
              {stale && <Notice tone="warn">The rule has changed since this was suggested. Reject it, or make a new change.</Notice>}
            </div>
            {canEdit && (
              <div className="fw-btn-row">
                {!stale && <Button variation="primary" size="small" label="Switch on" onClick={() => setDeciding({ version: d, action: "ACTIVATE" })} />}
                <Button size="small" label="Reject" onClick={() => setDeciding({ version: d, action: "REJECT" })} />
                {current && onEdit && <Button size="small" variation="link" label="Edit" onClick={() => onEdit(d)} />}
              </div>
            )}
          </div>
        );
      })}
      {deciding && <DecideDialog version={deciding.version} action={deciding.action} onClose={() => setDeciding(null)} />}
    </Card>
  );
}

/** A rule change from one sentence. The full mock only: the AI switch for flag data stays off for the engine. */
function DescribeDialog({ rules = [], unitOf, onUseDraft, onClose }) {
  const [text, setText] = useState("");
  const draft = useDraftRule();
  const submit = (e) => {
    e.preventDefault();
    draft.mutate(text);
  };
  const d = draft.data;
  const fieldError = draft.error && isCode(draft.error, ...FIELD_CODES) ? draft.error.message : undefined;
  const current = d && rules.find((r) => r.id === d.rule.id);
  return (
    <Modal
      title="Describe a change"
      onClose={onClose}
      footer={
        <>
          <Button label="Cancel" onClick={onClose} />
          <Button variation={d ? "secondary" : "primary"} type="submit" form="fw-describe" label={draft.isPending ? "Working…" : d ? "Try again" : "Suggest"} disabled={draft.isPending || !text.trim()} />
          {d && <Button variation="primary" label="Use this" onClick={() => onUseDraft(d.rule)} />}
        </>
      }
    >
      <form id="fw-describe" onSubmit={submit} noValidate>
        <Field label="What should change?" hint="For example: Flag more than 25 deliveries in 10 minutes." error={fieldError} required>
          {(p) => <textarea {...p} className="fw-textarea" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />}
        </Field>
        {draft.error && !fieldError && <Notice tone={isCode(draft.error, "TOO_MANY_OPEN") ? "warn" : "error"}>{draft.error.message}</Notice>}
        <div aria-live="polite">
          {d && (
            <div className="fw-draft-result">
              <h3>{d.rule.title} <AiTag /></h3>
              {ruleChanges(d.rule, current, unitOf).map((c) => <p key={c} className="change fw-num">{c}</p>)}
              <PreviewTiles preview={d.preview} />
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
}

/** What the engine runs while it has no rule search: its rules.yaml, as RULE_INFO mirrors it. */
function StarterRules() {
  return (
    <>
      <Notice tone="info">This engine does not let you change rules here yet.</Notice>
      <Card aria-labelledby="starter-h">
        <h2 id="starter-h" className="fw-section-title">The rules</h2>
        <div className="fw-table-wrap">
          <table className="fw-table">
            <caption className="fw-sr">Rules the engine knows</caption>
            <thead>
              <tr><th>Rule</th><th>What it checks</th><th>Severity</th><th>Measured as</th></tr>
            </thead>
            <tbody>
              {Object.entries(RULE_INFO).map(([id, r]) => (
                <tr key={id}>
                  <td>{r.title}{!r.enabled && <> <span className="fw-tag readonly">Switched off</span></>}</td>
                  <td>{CHECKS[r.check]}</td>
                  <td><SeverityTag severity={r.severity} /></td>
                  <td>{r.unit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

export default function Rules() {
  const { me, tz } = useSession();
  const rules = useRules();
  const signals = useSignals();
  const metrics = useMetrics();
  const { canEdit, locked, note, isPending } = useRuleRights(me, tz);
  const { error, refetch } = rules;
  const data = isPending ? undefined : rules.data; // not first as a page to read and then as one to change
  // The one open dialog: { edit: rule, preset }, { decide: version, action } or { describe: true }.
  const [dialog, setDialog] = useState(null);
  const close = () => setDialog(null);
  const unitOf = unitsOf(signals.data);
  const signalOf = (code) => (code ? (signals.data || []).find((s) => s.code === code) : undefined);
  const statsOf = (id) => metrics.data?.byRule?.find((r) => r.ruleId === id);
  const editFrom = (preset) => setDialog({ edit: data.find((r) => r.id === preset.id), preset });

  if (isMissing(rules)) {
    return (
      <>
        <div className="fw-page-head">
          <div>
            <h1>Rules</h1>
          </div>
        </div>
        <StarterRules />
      </>
    );
  }

  const paused = (data || []).filter((r) => r.status === "PAUSED").length;
  return (
    <>
      <div className="fw-page-head">
        <div>
          <h1>Rules{!canEdit && !isPending && <> <span className="fw-tag readonly">Read only</span></>}</h1>
          <p>
            These rules decide what is flagged.
            {data && ` ${data.length - paused} on, ${paused} off.`}
            {!me.permissions?.editRules && " Only a campaign manager can change them."}
            {canEdit && note && ` ${note}`}
          </p>
        </div>
        {canEdit && MOCK_PROFILE === "full" && data && <Button label="Describe a change" onClick={() => setDialog({ describe: true })} />}
      </div>
      {locked && <Notice tone="info" title="Read only while the campaign runs">{note}</Notice>}
      {canEdit && signals.isSuccess && !signals.data && <Notice tone="info">This engine does not let you change the limits here yet.</Notice>}
      {!isPending && <RuleDrafts canEdit={canEdit} rules={data || []} unitOf={unitOf} onEdit={signals.data ? editFrom : undefined} />}
      {!canEdit && data && <RuleGuide rules={data} statsOf={statsOf} known={!!metrics.data?.byRule} unitOf={unitOf} tz={tz} />}
      {(canEdit || !data) && <Card className="fw-flush" aria-label="All rules">
        {(rules.isLoading || isPending) && !error && <Loader label="Loading rules" />}
        {error && <ErrorState error={error} onRetry={refetch} />}
        {data && (
          <ul className="fw-rules">
            {data.map((rule) => (
              <RuleItem
                key={rule.id}
                rule={rule}
                signal={signalOf(rule.signal)}
                signalsKnown={!!signals.data}
                stats={statsOf(rule.id)}
                unitOf={unitOf}
                tz={tz}
                canEdit={canEdit}
                onEdit={(r) => setDialog({ edit: r })}
                onDecide={(version, action) => setDialog({ decide: version, action })}
              />
            ))}
          </ul>
        )}
      </Card>}
      {dialog?.edit && signalOf(dialog.edit.signal) && (
        <RuleEditor rule={dialog.edit} signal={signalOf(dialog.edit.signal)} preset={dialog.preset} unitOf={unitOf} onDone={close} />
      )}
      {dialog?.decide && <DecideDialog version={dialog.decide} action={dialog.action} onClose={close} />}
      {dialog?.describe && <DescribeDialog rules={data} unitOf={unitOf} onUseDraft={editFrom} onClose={close} />}
    </>
  );
}
