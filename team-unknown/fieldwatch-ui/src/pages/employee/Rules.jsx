// Rules: change them without code (rule design: one runner, rules as data).
// A rule is a signal that measures, its params, and `when` conditions that
// must all hold. Only a campaign manager changes a rule: a change is saved as
// a DRAFT version, and runs only once they switch it on. Flags already raised
// keep the version that raised them.
//   POST /fieldwatch/rule/v1/_search, /signal/v1/_search, /rule/v1/_create,
//   /rule/v1/_preview and /rule/v1/_update (ACTIVATE, PAUSE, REJECT).

import { useEffect, useRef, useState } from "react";
import { Button, Card, ErrorState, Field, Loader, Modal, Notice, SeverityTag, useToast } from "../../components/ui.jsx";
import { useSession } from "../../components/Shell.jsx";
import {
  isMissing, useCreateRule, useDecideRule, useDraftRule, useMetrics, usePreviewRule, useRuleDrafts, useRuleVersions, useRules, useSignals,
} from "../../hooks/fieldwatch/index.js";
import { CHECKS, METRIC_LABELS, OPS, PARAM_LABELS, REASONS, RULE_INFO, RULE_STATUS, SEVERITY } from "../../utils/constants.js";
import { conditionText, formatDateTime, formatPct, paramList, paramValue, ruleChanges } from "../../utils/format.js";
import { FIELD_CODES, isCode } from "../../services/errors.js";
import { MOCK_PROFILE } from "../../services/http.js";

/** A function from a metric's name to its unit, from the signal catalog. */
const unitsOf = (signals) => {
  const units = Object.fromEntries((signals || []).flatMap((s) => (s.metrics || []).map((m) => [m.name, m.unit])));
  return (metric) => units[metric] || "";
};

/** "Rule.when[0].limit" to "when[0].limit", "Rule.params.window_minutes" to "params.window_minutes". */
const ruleField = (param) => String(param).replace(/^Rule\./, "");

function ParamChips({ params }) {
  const list = paramList(params);
  if (!list.length) return null;
  return (
    <div className="fw-params">
      {list.map((p) => (
        <span key={p.key} className="fw-tag" title={p.key}>
          {p.label}: <b className="fw-num">{paramValue(p)}</b>
        </span>
      ))}
    </div>
  );
}

/** "Flags when deliveries in the window over 20 and packs involved at least 10." */
function Conditions({ rule, unitOf }) {
  if (!rule.when?.length) return <p className="fw-small fw-muted about">No conditions: this rule has nothing to measure yet.</p>;
  const text = rule.when.map((c) => conditionText(c, unitOf(c.metric)).toLowerCase()).join(" and ");
  const skips = rule.skipWhen?.length || 0;
  return (
    <p className="fw-small about">
      Flags when {text}.
      {skips > 0 && <span className="fw-muted"> Skipped in {skips} {skips === 1 ? "case" : "cases"}, such as a known reason.</span>}
    </p>
  );
}

function PreviewTiles({ preview }) {
  if (!preview) return null;
  return (
    <div className="fw-preview" aria-live="polite">
      <div>
        <b className="fw-num">{preview.flagsWithThisRule}</b>
        flags on the loaded campaign day (now {preview.flagsNow}): {preview.newlyFlagged} new, {preview.noLongerFlagged} no longer flagged
      </div>
      <div>
        <b className="fw-num">{preview.confirmedThatWouldBeLost}</b>
        confirmed problems that would no longer be flagged
      </div>
      <div>
        <b className="fw-num">{preview.dismissedThatWouldGo}</b>
        false alarms that would go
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
 * The editor for one rule: its params, its conditions' limits and its
 * severity, with a required reason. Saves a DRAFT based on the version that
 * runs; a campaign manager switches it on from "Drafts waiting".
 */
function RuleEditor({ rule, signal, preset, unitOf, onDone }) {
  const toast = useToast();
  const save = useCreateRule();
  const previewer = usePreviewRule();
  const start = preset || rule;
  const [params, setParams] = useState(() => ({ ...rule.params, ...(start.params || {}) }));
  const [limits, setLimits] = useState(() => rule.when.map((c) => start.when?.find((x) => x.metric === c.metric)?.limit ?? c.limit));
  const [severity, setSeverity] = useState(start.severity || rule.severity);
  const [reason, setReason] = useState(preset?.reason || "");
  const [errors, setErrors] = useState({});
  const [general, setGeneral] = useState(null);
  const formRef = useRef(null);

  // Opened from a draft in the other column: bring the editor into view.
  useEffect(() => {
    if (!preset) return;
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    formRef.current?.querySelector("input")?.focus({ preventScroll: true });
  }, [preset]);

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
      onSuccess: (saved) => {
        toast(`Saved as draft version ${saved.version} of ${rule.id}. It runs once you switch it on under “Drafts waiting”.`, "success");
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
    <form className="fw-editor" onSubmit={submit} noValidate ref={formRef}>
      <h4>Change {rule.id} (from version {rule.version})</h4>
      {preset && <Notice tone="info">Filled in from a draft. Check every value before saving.</Notice>}
      {general && <Notice tone={general.tone}>{general.text}</Notice>}
      <div className="row">
        {rule.when.map((c, i) => {
          const spec = metricSpec(c.metric);
          const unit = unitOf(c.metric);
          return (
            <Field
              key={`when-${c.metric}`}
              label={`${METRIC_LABELS[c.metric] || c.metric}: flag when ${OPS[c.op] || c.op}`}
              hint={`${spec?.min ?? "–"} to ${spec?.max ?? "–"}${unit ? ` ${unit}` : ""}. Now ${c.limit}.`}
              error={errors[`when[${i}].limit`]}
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
            <Field key={key} label={label} hint={`${spec.min} to ${spec.max}${unit ? ` ${unit}` : ""}. Now ${rule.params[spec.name]}.`} error={errors[key]}>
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
        <Field label="Severity" hint="Sets the email timing and escalation." error={errors.severity}>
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
      <Field label="Why this change" required error={errors.reason} hint="Saved with the version, so the team knows why the rule changed.">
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
      <div className="fw-btn-row">
        <Button label={previewer.isPending ? "Checking…" : "Preview on the campaign day"} onClick={runPreview} disabled={previewer.isPending} />
        <Button variation="primary" type="submit" label={save.isPending ? "Saving…" : "Save as draft"} disabled={save.isPending || nothingChanged} />
        <Button variation="link" label="Cancel" onClick={onDone} />
      </div>
    </form>
  );
}

const DECISIONS = {
  ACTIVATE_DRAFT: {
    title: (v) => `Switch on version ${v.version} of ${v.id}?`,
    description: "It replaces the version that runs now, for new records from now on. Flags already raised keep the version that raised them.",
    button: "Switch on",
    missing: "Say why you switch this draft on.",
    done: (v) => `${v.id} version ${v.version} runs now.`,
  },
  ACTIVATE: {
    title: (v) => `Switch ${v.id} on again?`,
    description: "It raises flags again for new records from now on.",
    button: "Switch on",
    missing: "Say why you switch this rule on.",
    done: (v) => `${v.id} runs again.`,
  },
  PAUSE: {
    title: (v) => `Pause ${v.id}?`,
    description: "It stops raising new flags until someone switches it on again. Flags it already raised stay open.",
    button: "Pause",
    missing: "Say why you pause this rule.",
    done: (v) => `${v.id} is paused.`,
  },
  REJECT: {
    title: (v) => `Reject draft version ${v.version} of ${v.id}?`,
    description: "The rule stays as it is. The draft is kept in the version history.",
    button: "Reject",
    missing: "Say why you reject this draft.",
    done: () => "Draft rejected; the rule is unchanged.",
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
          toast(kind.done(version), "success");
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
      title={kind.title(version)}
      description={kind.description}
      onClose={() => !decide.isPending && onClose()}
      footer={
        <>
          <Button label="Cancel" onClick={onClose} disabled={decide.isPending} />
          <Button variation="primary" label={decide.isPending ? "Saving…" : kind.button} onClick={confirm} disabled={decide.isPending} />
        </>
      }
    >
      {general && <Notice tone="warn">{general}</Notice>}
      <Field label="Why" required error={error} hint="Kept with the version, so the team knows why.">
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

function VersionHistory({ ruleId, unitOf, tz }) {
  const { data, isLoading, error, refetch } = useRuleVersions(ruleId);
  if (isLoading) return <Loader label="Loading versions" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  if (!data) return <p className="fw-small fw-muted">The engine does not list rule versions yet.</p>;
  return (
    <div className="fw-table-wrap fw-mt">
      <table className="fw-table">
        <caption className="fw-sr">Versions of {ruleId}</caption>
        <thead>
          <tr><th>Version</th><th>Values</th><th>Proposed</th><th>Decided</th></tr>
        </thead>
        <tbody>
          {data.map((v) => {
            const live = v.status === "ACTIVE" || v.status === "PAUSED";
            const values = [...(v.when || []).map((c) => conditionText(c, unitOf(c.metric))), ...paramList(v.params).map((p) => `${p.label} ${paramValue(p)}`)];
            return (
              <tr key={v.version} className={live ? "live" : ""}>
                <td>
                  v{v.version}
                  <br />
                  <span className="fw-small fw-muted">{RULE_STATUS[v.status]?.label || v.status}</span>
                </td>
                <td className="fw-num fw-small">
                  {values.join("; ") || "–"}
                  {v.severity && <> · <SeverityTag severity={v.severity} /></>}
                </td>
                <td className="fw-small">
                  {v.proposedBy === "AI" ? <span className="fw-tag ai">AI draft</span> : "A person"}
                  {v.basedOnVersion != null && <span className="fw-muted"> from v{v.basedOnVersion}</span>}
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

function RuleItem({ rule, signal, stats, draftWaiting, canEdit, editing, preset, unitOf, onEdit, onCloseEdit, tz }) {
  const [history, setHistory] = useState(false);
  const [deciding, setDeciding] = useState(null); // "PAUSE" | "ACTIVATE"
  const s = stats || {};
  const reasons = Object.entries(s.dismissReasons || {}).filter(([, n]) => n > 0);
  const info = RULE_INFO[rule.id];
  const paused = rule.status === "PAUSED";
  return (
    <article className="fw-rule" aria-labelledby={`r-${rule.id}`}>
      <div className="fw-rule-head">
        <h3 id={`r-${rule.id}`}>
          {rule.title}
          <span className="fw-mono fw-muted">{rule.id} v{rule.version}</span>
        </h3>
        <div className="fw-btn-row">
          <SeverityTag severity={rule.severity} />
          {paused && <span className="fw-tag readonly">Paused</span>}
          {draftWaiting && <span className="fw-tag escalated">Draft waiting</span>}
        </div>
      </div>
      {info?.check && <p className="fw-small fw-muted about">{CHECKS[info.check]}</p>}
      <Conditions rule={rule} unitOf={unitOf} />
      <ParamChips params={rule.params} />
      <p className="fw-small fw-muted">Innocent reason shown: “{rule.innocentReason}”</p>
      {stats && (
        <p className="fw-small today">
          So far: <b className="fw-num">{s.flags ?? 0}</b> flag{s.flags === 1 ? "" : "s"}
          {s.open != null && <>, {s.open} open</>}, {s.closed ?? 0} closed, <b className="fw-num">{s.dismissed ?? 0}</b> dismissed (
          {formatPct(s.dismissalRate)} false-alarm rate)
          {reasons.length > 0 && <> · reasons: {reasons.map(([k, n]) => `${REASONS[k] || k} ×${n}`).join(", ")}</>}
        </p>
      )}
      {!signal && (
        <p className="fw-small fw-muted">
          {rule.signal
            ? "The engine does not describe this rule's signal, so it cannot be changed here."
            : "This rule has no signal in the engine, so it cannot be changed or switched on."}
        </p>
      )}
      <div className="fw-btn-row fw-mt">
        {canEdit && signal && !editing && <Button size="small" label="Change rule" onClick={onEdit} />}
        {canEdit && !paused && <Button size="small" label="Pause" onClick={() => setDeciding("PAUSE")} />}
        {canEdit && paused && signal && <Button size="small" label="Switch on" onClick={() => setDeciding("ACTIVATE")} />}
        <Button size="small" variation="link" label={history ? "Hide versions" : "Version history"} onClick={() => setHistory((h) => !h)} aria-expanded={history} />
      </div>
      {editing && signal && (
        <RuleEditor key={JSON.stringify(preset || {})} rule={rule} signal={signal} preset={preset} unitOf={unitOf} onDone={onCloseEdit} />
      )}
      {history && <VersionHistory ruleId={rule.id} unitOf={unitOf} tz={tz} />}
      {deciding && <DecideDialog version={rule} action={deciding} onClose={() => setDeciding(null)} />}
    </article>
  );
}

/** Draft versions waiting for a campaign manager, with switch on and reject. Exported for its tests. */
export function RuleDrafts({ canEdit, rules = [], unitOf = () => "", onEdit }) {
  const { data, isLoading, error, refetch } = useRuleDrafts();
  const [deciding, setDeciding] = useState(null); // { version, action }
  if (isLoading) return <Loader label="Loading drafts" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  if (!data) return <p className="fw-muted fw-small">The engine does not list rule drafts yet.</p>;
  const drafts = data.filter((d) => d.status === "DRAFT");
  return (
    <>
      {drafts.length === 0 && (
        <p className="fw-muted fw-small">
          No drafts waiting. A draft appears when someone saves a rule change, or when a rule's flags are often dismissed as threshold-related false alarms.
        </p>
      )}
      {drafts.map((d) => {
        const current = rules.find((r) => r.id === d.id);
        const changes = ruleChanges(d, current, unitOf);
        const stale = current && d.basedOnVersion != null && d.basedOnVersion !== current.version;
        return (
          <div key={`${d.id}-${d.version}`} className="fw-suggestion">
            <div className="fw-small fw-muted">
              {d.id} · {d.title} · draft v{d.version}
              {d.basedOnVersion != null && <> from v{d.basedOnVersion}</>} {d.proposedBy === "AI" && <span className="fw-tag ai">AI draft</span>}
            </div>
            {changes.length ? (
              <ul className="change fw-num">
                {changes.map((c) => <li key={c}>{c}</li>)}
              </ul>
            ) : (
              <div className="change">{current ? "No change from the version that runs." : "A new rule."}</div>
            )}
            {d.reason && <p>{d.reason}</p>}
            {stale && (
              <Notice tone="warn">
                Based on version {d.basedOnVersion}, but version {current.version} runs now. Reject it, or make a new draft from the version that runs.
              </Notice>
            )}
            {canEdit ? (
              <div className="fw-btn-row">
                {!stale && <Button variation="primary" size="small" label="Switch on" onClick={() => setDeciding({ version: d, action: "ACTIVATE" })} />}
                <Button size="small" label="Reject" onClick={() => setDeciding({ version: d, action: "REJECT" })} />
                {current && onEdit && <Button size="small" variation="link" label="Edit in the rule editor" onClick={() => onEdit(d)} />}
              </div>
            ) : (
              <p className="fw-small fw-muted">Only a campaign manager switches a draft on or rejects it.</p>
            )}
          </div>
        );
      })}
      {deciding && <DecideDialog version={deciding.version} action={deciding.action} onClose={() => setDeciding(null)} />}
    </>
  );
}

/** A rule change from one sentence. The full mock only: the AI switch for flag data stays off for the engine. */
function DraftRule({ rules = [], unitOf, onUseDraft }) {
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
    <form onSubmit={submit} noValidate>
      <Field
        label="Describe a rule change in a sentence"
        hint="For example: Flag more than 25 deliveries in 10 minutes. AI turns it into a draft of one of the rules; nothing is saved until you save it."
        error={fieldError}
      >
        {(p) => <textarea {...p} className="fw-textarea" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />}
      </Field>
      {draft.error && !fieldError && <Notice tone={isCode(draft.error, "TOO_MANY_OPEN") ? "warn" : "error"}>{draft.error.message}</Notice>}
      <Button type="submit" label={draft.isPending ? "Drafting…" : "Draft rule"} disabled={draft.isPending || !text.trim()} />
      {d && (
        <div className="fw-editor">
          <div className="fw-small fw-muted">
            Draft for {d.rule.id} ({d.rule.title}) <span className="fw-tag ai">AI draft: check it</span>
          </div>
          <ul className="fw-small fw-num">
            {ruleChanges(d.rule, current, unitOf).map((c) => <li key={c}>{c}</li>)}
          </ul>
          <PreviewTiles preview={d.preview} />
          <Button variation="primary" size="small" label="Review in the rule editor" onClick={() => onUseDraft(d.rule)} />
        </div>
      )}
    </form>
  );
}

/** What the engine runs while it has no rule search: its rules.yaml, as RULE_INFO mirrors it. */
function StarterRules() {
  return (
    <>
      <Notice tone="info" title="Rule changes are not built in the engine yet">
        The engine reads its rules from rules.yaml. Changing a rule, drafts and version history work here once the engine has POST
        /fieldwatch/rule/v1/_search.
      </Notice>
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
                  <td><span className="fw-mono">{id}</span><br />{r.title}{!r.enabled && <> <span className="fw-tag readonly">Switched off</span></>}</td>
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
  const drafts = useRuleDrafts();
  const { data, isLoading, error, refetch } = rules;
  const [editing, setEditing] = useState(null); // { ruleId, preset }
  const canEdit = !!me.permissions?.editRules;
  const unitOf = unitsOf(signals.data);
  const signalOf = (code) => (signals.data || []).find((s) => s.code === code);
  const statsOf = (id) => metrics.data?.byRule?.find((r) => r.ruleId === id);
  const draftWaiting = (id) => (drafts.data || []).some((d) => d.id === id && d.status === "DRAFT");
  const edit = (ruleId, preset = null) => {
    setEditing({ ruleId, preset });
    if (preset) document.getElementById(`r-${ruleId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  if (isMissing(rules)) {
    return (
      <>
        <div className="fw-page-head">
          <div>
            <h1>Rules</h1>
            <p>Fixed rules decide what is flagged; AI never does.</p>
          </div>
        </div>
        <StarterRules />
      </>
    );
  }

  const running = (data || []).filter((r) => r.status === "ACTIVE").length;
  const paused = (data || []).filter((r) => r.status === "PAUSED").length;
  return (
    <>
      <div className="fw-page-head">
        <div>
          <h1>Rules</h1>
          <p>
            Fixed rules decide what is flagged; AI never does. Change a rule without code: a change is saved as a draft, and runs only once a campaign
            manager switches it on. Flags already raised keep the version that raised them.
          </p>
        </div>
      </div>
      {!canEdit && <Notice tone="info">You can see the rules and their false-alarm history. Only a campaign manager changes them.</Notice>}
      {canEdit && signals.isSuccess && !signals.data && (
        <Notice tone="info">The engine does not list its signals yet, so the allowed ranges are unknown and rules cannot be changed here.</Notice>
      )}
      <div className="fw-detail">
        <Card aria-labelledby="rules-h">
          <h2 id="rules-h" className="fw-section-title">Rules {data && `· ${running} running, ${paused} paused`}</h2>
          {isLoading && <Loader label="Loading rules" />}
          {error && <ErrorState error={error} onRetry={refetch} />}
          {data?.map((rule) => (
            <RuleItem
              key={rule.id}
              rule={rule}
              signal={rule.signal ? signalOf(rule.signal) : null}
              stats={statsOf(rule.id)}
              draftWaiting={draftWaiting(rule.id)}
              unitOf={unitOf}
              tz={tz}
              canEdit={canEdit}
              editing={editing?.ruleId === rule.id}
              preset={editing?.ruleId === rule.id ? editing.preset : null}
              onEdit={() => edit(rule.id)}
              onCloseEdit={() => setEditing(null)}
            />
          ))}
        </Card>
        <div>
          <Card aria-labelledby="drafts-h">
            <h2 id="drafts-h" className="fw-section-title">Drafts waiting</h2>
            <p className="fw-small fw-muted">
              Rule changes saved as drafts, by a person or by the AI from threshold-related dismissals. The number comes from the data; a campaign manager
              decides.
            </p>
            <RuleDrafts canEdit={canEdit} rules={data || []} unitOf={unitOf} onEdit={(d) => edit(d.id, d)} />
          </Card>
          {canEdit && MOCK_PROFILE === "full" && (
            <Card aria-labelledby="draft-h">
              <h2 id="draft-h" className="fw-section-title">Draft a rule change from plain English</h2>
              <DraftRule rules={data || []} unitOf={unitOf} onUseDraft={(rule) => edit(rule.id, rule)} />
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
