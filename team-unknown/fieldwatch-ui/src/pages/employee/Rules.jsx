// Rules: tune without code (FR-4, FR-9, FR-16, FR-18). A person approves
// every change; approving creates a new rule version and flags already
// raised keep the version that raised them.

import { useEffect, useRef, useState } from "react";
import { Button, Card, ErrorState, Field, Loader, Modal, Notice, SeverityTag, useToast } from "../../components/ui.jsx";
import { useSession } from "../../components/Shell.jsx";
import {
  isMissing, useCreateRuleVersion, useDecideSuggestion, useDraftRule, usePreviewRule, useRuleVersions, useRules, useSuggestions,
} from "../../hooks/fieldwatch/index.js";
import { CHECKS, REASONS, RULE_INFO, SEVERITY } from "../../utils/constants.js";
import { formatDateTime, formatPct, paramList, paramText, paramValue } from "../../utils/format.js";
import { ApiError } from "../../services/errors.js";

const paramName = (rule, key) => paramList({ [key]: 0 }, rule?.tunable)[0].label;

function ParamChips({ rule, params }) {
  return (
    <div className="fw-params">
      {paramList(params, rule.tunable).map((p) => (
        <span key={p.key} className="fw-tag" title={p.key}>
          {p.label}: <b className="fw-num">{paramValue(p)}</b>
        </span>
      ))}
    </div>
  );
}

function PreviewTiles({ preview }) {
  if (!preview) return null;
  return (
    <div className="fw-preview" aria-live="polite">
      <div>
        <b className="fw-num">{preview.would_flag}</b>
        flags over the whole replay day (now {preview.currently_flagged})
      </div>
      <div>
        <b className="fw-num">{preview.confirmed_kept} of {preview.confirmed_total}</b>
        confirmed flags still raised
      </div>
      <div>
        <b className="fw-num">{preview.dismissed_avoided} of {preview.dismissed_total}</b>
        false alarms avoided
      </div>
    </div>
  );
}

function RuleEditor({ rule, draft, onDone }) {
  const toast = useToast();
  const save = useCreateRuleVersion();
  const previewer = usePreviewRule();
  const [params, setParams] = useState(() => ({ ...rule.params, ...(draft?.params || {}) }));
  const [severity, setSeverity] = useState(draft?.severity || rule.severity);
  const [note, setNote] = useState(draft?.note || "");
  const [errors, setErrors] = useState({});
  const [general, setGeneral] = useState(null);
  const formRef = useRef(null);

  // Opened from a draft in the other column: bring the editor into view.
  useEffect(() => {
    if (!draft) return;
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    formRef.current?.querySelector("input")?.focus({ preventScroll: true });
  }, [draft]);

  const changedParams = Object.fromEntries(Object.entries(params).filter(([k, v]) => Number(v) !== rule.params[k]));
  const nothingChanged = !Object.keys(changedParams).length && severity === rule.severity;

  const runPreview = () => previewer.mutate({ ruleId: rule.rule_id, params: Object.fromEntries(rule.tunable.map((t) => [t.param, Number(params[t.param])])) }, {
    onError: (e) => setGeneral({ tone: "error", text: e.message }),
  });

  const submit = (e) => {
    e.preventDefault();
    setGeneral(null);
    save.mutate(
      { ruleId: rule.rule_id, change: { base_version: rule.version, params: Object.fromEntries(Object.entries(changedParams).map(([k, v]) => [k, Number(v)])), severity, note: note.trim() || undefined } },
      {
        onSuccess: (saved) => {
          toast(`${rule.rule_id} is now version ${saved.version}. New flags use it; flags already raised keep their version.`, "success");
          onDone();
        },
        onError: (err) => {
          if (err instanceof ApiError && err.status === 422) setErrors(Object.fromEntries(err.fields.map((f) => [f.replace(/^params\./, ""), err.message])));
          setGeneral({ tone: err.status === 409 ? "warn" : "error", text: err.message });
        },
      },
    );
  };

  return (
    <form className="fw-editor" onSubmit={submit} noValidate ref={formRef}>
      <h4>New version of {rule.rule_id} (from version {rule.version})</h4>
      {draft && <Notice tone="info">Prefilled from an AI draft. Check every value before saving.</Notice>}
      {general && <Notice tone={general.tone}>{general.text}</Notice>}
      <div className="row">
        {rule.tunable.map((t) => (
          <Field key={t.param} label={t.label} hint={`${t.min} to ${t.max} ${t.unit}. Now ${rule.params[t.param]}.`} error={errors[t.param]}>
            {(p) => (
              <input
                {...p}
                className="fw-input fw-num"
                type="number"
                min={t.min}
                max={t.max}
                step={t.step}
                value={params[t.param]}
                onChange={(e) => {
                  setParams((v) => ({ ...v, [t.param]: e.target.value }));
                  setErrors((x) => ({ ...x, [t.param]: undefined }));
                  previewer.reset();
                }}
              />
            )}
          </Field>
        ))}
        <Field label="Severity" hint="Sets the email timing and escalation.">
          {(p) => (
            <select {...p} className="fw-select" value={severity} onChange={(e) => setSeverity(e.target.value)}>
              {Object.entries(SEVERITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          )}
        </Field>
      </div>
      <Field label="Why this change" hint="Optional. Saved with the version.">
        {(p) => <textarea {...p} className="fw-textarea" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />}
      </Field>
      <PreviewTiles preview={previewer.data} />
      <div className="fw-btn-row">
        <Button label={previewer.isPending ? "Checking…" : "Preview on the replay day"} onClick={runPreview} disabled={previewer.isPending} />
        <Button variation="primary" type="submit" label={save.isPending ? "Saving…" : "Approve and save as new version"} disabled={save.isPending || nothingChanged} />
        <Button variation="link" label="Cancel" onClick={onDone} />
      </div>
    </form>
  );
}

function VersionHistory({ ruleId, tunable, tz }) {
  const { data, isLoading, error, refetch } = useRuleVersions(ruleId);
  if (isLoading) return <Loader label="Loading versions" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  if (!data) return <p className="fw-small fw-muted">The engine does not list rule versions yet.</p>;
  return (
    <div className="fw-table-wrap fw-mt">
      <table className="fw-table">
        <caption className="fw-sr">Versions of {ruleId}</caption>
        <thead>
          <tr><th>Version</th><th>Values</th><th>Approved</th><th>Why</th></tr>
        </thead>
        <tbody>
          {data.map((v) => (
            <tr key={v.version} className={v.active ? "live" : ""}>
              <td>v{v.version}{v.active ? " (active)" : ""}</td>
              <td className="fw-num">{paramText(v.params, tunable)}</td>
              <td>{v.approved_by_label || v.approved_by || "–"}<br /><span className="fw-muted fw-small">{v.approved_at ? formatDateTime(v.approved_at, tz) : ""}</span></td>
              <td>{v.note || "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RuleItem({ rule, canEdit, editing, onEdit, onCloseEdit, draft, tz }) {
  const [history, setHistory] = useState(false);
  const s = rule.stats || {};
  const reasons = Object.entries(s.dismiss_reasons || {});
  return (
    <article className="fw-rule" aria-labelledby={`r-${rule.rule_id}`}>
      <div className="fw-rule-head">
        <h3 id={`r-${rule.rule_id}`}>
          {rule.title}
          <span className="fw-mono fw-muted">{rule.rule_id} v{rule.version}</span>
        </h3>
        <div className="fw-btn-row">
          <SeverityTag severity={rule.severity} />
          {!rule.enabled && <span className="fw-tag readonly">Switched off</span>}
          {rule.pending_suggestions > 0 && <span className="fw-tag escalated">Suggestion waiting</span>}
        </div>
      </div>
      <p className="fw-small fw-muted about">
        {CHECKS[rule.check]} · measured as {rule.unit} · innocent reason shown: “{rule.innocent_reason}”
      </p>
      <ParamChips rule={rule} params={rule.params} />
      <p className="fw-small today">
        So far today: <b className="fw-num">{s.flags ?? 0}</b> flag{s.flags === 1 ? "" : "s"}, {s.open ?? 0} open, {s.closed ?? 0} closed,{" "}
        <b className="fw-num">{s.dismissed ?? 0}</b> dismissed ({formatPct(s.dismissal_rate)} false-alarm rate)
        {reasons.length > 0 && <> · reasons: {reasons.map(([k, n]) => `${REASONS[k] || k} ×${n}`).join(", ")}</>}
      </p>
      <div className="fw-btn-row fw-mt">
        {canEdit && rule.tunable?.length > 0 && !editing && <Button size="small" label="Change threshold" onClick={onEdit} />}
        <Button size="small" variation="link" label={history ? "Hide versions" : "Version history"} onClick={() => setHistory((h) => !h)} aria-expanded={history} />
      </div>
      {editing && <RuleEditor key={JSON.stringify(draft || {})} rule={rule} draft={draft} onDone={onCloseEdit} />}
      {history && <VersionHistory ruleId={rule.rule_id} tunable={rule.tunable} tz={tz} />}
    </article>
  );
}

/** Threshold suggestions with approve and reject. Exported for its tests. */
export function Suggestions({ canEdit, rules = [], tz }) {
  const ruleOf = (id) => rules.find((r) => r.rule_id === id);
  const { data, isLoading, error, refetch } = useSuggestions();
  const decide = useDecideSuggestion();
  const toast = useToast();
  const [asking, setAsking] = useState(null); // { s, decision }
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState();
  if (isLoading) return <Loader label="Loading suggestions" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  if (!data) return <p className="fw-muted fw-small">The engine does not make threshold suggestions yet.</p>;
  const pending = data.filter((s) => !s.decision);
  const decided = data.filter((s) => s.decision);
  const ask = (s, decision) => {
    setNote("");
    setNoteError(undefined);
    setAsking({ s, decision });
  };
  const confirm = () => {
    const { s, decision } = asking;
    // A rejection must say why: it is what the team reads when the suggestion comes back.
    if (decision === "REJECT" && !note.trim()) {
      setNoteError("Say why you reject this suggestion.");
      return;
    }
    decide.mutate(
      { id: s.id, decision, note: note.trim() || undefined },
      {
        onSuccess: (res) => {
          setAsking(null);
          toast(decision === "APPROVE" ? `Approved: ${s.rule_id} is now version ${res.rule?.version}.` : "Suggestion rejected; the rule is unchanged.", "success");
        },
        onError: (e) => (e.status === 422 && e.fields?.includes("note") ? setNoteError(e.message) : toast(e.message, "error")),
      },
    );
  };
  const approving = asking?.decision === "APPROVE";
  return (
    <>
      {pending.length === 0 && <p className="fw-muted fw-small">No suggestions waiting. They appear when a rule's flags are dismissed as threshold-related false alarms.</p>}
      {pending.map((s) => (
        <div key={s.id} className="fw-suggestion">
          <div className="fw-small fw-muted">{s.rule_id} · {s.rule_title}</div>
          <div className="change fw-num">
            {paramName(ruleOf(s.rule_id), s.param)}: {s.current_value} → {s.proposed_value ?? "no safe value"}
          </div>
          <p>{s.note} {s.note_source === "ai" && <span className="fw-tag ai">AI-written</span>}</p>
          <p className="fw-small fw-muted">
            From {s.evidence.dismissals} dismissals ({Object.entries(s.evidence.reasons || {}).map(([k, n]) => `${REASONS[k] || k} ×${n}`).join(", ")}). Largest dismissed value {s.evidence.largest_dismissed_measured}
            {s.evidence.smallest_confirmed_measured != null && `, smallest confirmed value ${s.evidence.smallest_confirmed_measured}`}.
          </p>
          {canEdit ? (
            <div className="fw-btn-row">
              {s.proposed_value != null && <Button variation="primary" size="small" label="Approve" onClick={() => ask(s, "APPROVE")} disabled={decide.isPending} />}
              <Button size="small" label="Reject" onClick={() => ask(s, "REJECT")} disabled={decide.isPending} />
            </div>
          ) : (
            <p className="fw-small fw-muted">A rules owner (district supervisor or campaign manager) approves or rejects this.</p>
          )}
        </div>
      ))}
      {decided.length > 0 && (
        <details className="fw-details">
          <summary className="fw-small">Decided ({decided.length})</summary>
          <ul className="fw-small">
            {decided.map((s) => (
              <li key={s.id}>
                {s.rule_id} {paramName(ruleOf(s.rule_id), s.param).toLowerCase()} {s.current_value} → {s.proposed_value ?? "none"}: {s.decision === "APPROVE" ? "approved" : "rejected"} by {s.decided_by_label || s.decided_by} at {formatDateTime(s.decided_at, tz)}
                {s.decision_note && <>: “{s.decision_note}”</>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {asking && (
        <Modal
          title={approving ? `Approve ${asking.s.rule_id}: ${paramName(ruleOf(asking.s.rule_id), asking.s.param).toLowerCase()} ${asking.s.current_value} → ${asking.s.proposed_value}?` : `Reject this suggestion for ${asking.s.rule_id}?`}
          description={
            approving
              ? "This saves a new rule version that applies to new records from now on. Flags already raised keep the version that raised them."
              : "The rule stays as it is. The suggestion comes back only if more threshold-related dismissals arrive."
          }
          onClose={() => !decide.isPending && setAsking(null)}
          footer={
            <>
              <Button label="Cancel" onClick={() => setAsking(null)} disabled={decide.isPending} />
              <Button
                variation="primary"
                label={decide.isPending ? "Saving…" : approving ? "Approve and save" : "Reject"}
                onClick={confirm}
                disabled={decide.isPending}
              />
            </>
          }
        >
          <Field
            label={approving ? "Why (optional)" : "Why"}
            required={!approving}
            error={approving ? undefined : noteError}
            hint={approving ? "Kept in the version history." : "Kept with the decision, so the team knows why the rule stays as it is."}
          >
            {(p) => (
              <textarea
                {...p}
                className="fw-textarea"
                maxLength={500}
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                  setNoteError(undefined);
                }}
              />
            )}
          </Field>
        </Modal>
      )}
    </>
  );
}

function DraftRule({ rules = [], onUseDraft }) {
  const [text, setText] = useState("");
  const draft = useDraftRule();
  const submit = (e) => {
    e.preventDefault();
    draft.mutate(text);
  };
  const d = draft.data;
  return (
    <form onSubmit={submit} noValidate>
      <Field label="Describe a rule in a sentence" hint="For example: Flag more than 25 deliveries in 10 minutes. AI turns it into one of the nine checks; nothing is saved until you approve it." error={draft.error?.status === 422 ? draft.error.message : undefined}>
        {(p) => <textarea {...p} className="fw-textarea" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />}
      </Field>
      {draft.error && draft.error.status !== 422 && <Notice tone={draft.error.status === 503 ? "warn" : "error"}>{draft.error.message}</Notice>}
      <Button type="submit" label={draft.isPending ? "Drafting…" : "Draft rule"} disabled={draft.isPending || !text.trim()} />
      {d && (
        <div className="fw-editor">
          <div className="fw-small fw-muted">
            Draft for {d.rule_id} ({CHECKS[d.check]}) <span className="fw-tag ai">AI draft: check it</span>
          </div>
          <ParamChips rule={rules.find((r) => r.rule_id === d.rule_id) || {}} params={d.draft.params} />
          <PreviewTiles preview={d.preview} />
          <Button variation="primary" size="small" label="Review in the rule editor" onClick={() => onUseDraft(d)} />
        </div>
      )}
    </form>
  );
}

/** What the engine runs while it has no rules API: its rules.yaml, as RULE_INFO mirrors it. */
function StarterRules() {
  return (
    <>
      <Notice tone="info" title="Rule changes are not built in the engine yet">
        The engine reads its rules from rules.yaml, where seven of its nine checks are switched on. Changing a threshold, suggestions and drafts work here once the engine has GET /api/rules and rule versions.
      </Notice>
      <Card aria-labelledby="starter-h">
        <h2 id="starter-h" className="fw-section-title">The nine rules</h2>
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
  const { data, isLoading, error, refetch } = rules;
  const [editing, setEditing] = useState(null); // { ruleId, draft }
  const canEdit = !!me.permissions?.edit_rules;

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

  return (
    <>
      <div className="fw-page-head">
        <div>
          <h1>Rules</h1>
          <p>
            Fixed rules decide what is flagged; AI never does. Change a threshold without code: a person approves every change, and each one becomes a new version.
          </p>
        </div>
      </div>
      {!canEdit && <Notice tone="info">You can see the rules and their false-alarm history. A district supervisor or campaign manager changes them.</Notice>}
      <div className="fw-detail">
        <Card aria-labelledby="rules-h">
          <h2 id="rules-h" className="fw-section-title">Active rules {data && `· highest version ${data.rules_version}`}</h2>
          {isLoading && <Loader label="Loading rules" />}
          {error && <ErrorState error={error} onRetry={refetch} />}
          {data?.items.map((rule) => (
            <RuleItem
              key={rule.rule_id}
              rule={rule}
              tz={tz}
              canEdit={canEdit}
              editing={editing?.ruleId === rule.rule_id}
              draft={editing?.ruleId === rule.rule_id ? editing.draft : null}
              onEdit={() => setEditing({ ruleId: rule.rule_id, draft: null })}
              onCloseEdit={() => setEditing(null)}
            />
          ))}
        </Card>
        <div>
          <Card aria-labelledby="sug-h">
            <h2 id="sug-h" className="fw-section-title">Suggested thresholds</h2>
            <p className="fw-small fw-muted">Computed from dismissals with a threshold-related reason. The number comes from the data; a person decides.</p>
            <Suggestions canEdit={canEdit} rules={data?.items} tz={tz} />
          </Card>
          {canEdit && (
            <Card aria-labelledby="draft-h">
              <h2 id="draft-h" className="fw-section-title">Draft a rule from plain English</h2>
              <DraftRule rules={data?.items} onUseDraft={(d) => {
                setEditing({ ruleId: d.rule_id, draft: d.draft });
                document.getElementById(`r-${d.rule_id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
              }} />
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
