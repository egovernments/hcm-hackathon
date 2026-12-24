import { ruleName } from "../lib/explain";
import { useState } from "react";
import { api } from "../api/client";
import type { ActsRole, Rule, RuleChange, RulePatch, Severity } from "../api/types";
import { Chip, Empty, ErrorNote, Skeleton, useAction, useLoad } from "../components/ui";
import { clock, num } from "../lib/format";
import { describeChange, paramLabel } from "../lib/ruleDiff";
import { CHANNEL, CHANNELS, SEVERITY } from "../labels";
import { useLive } from "../live";
import { useSession } from "../session";

type Params = Record<string, unknown>;
interface Draft {
  enabled: boolean;
  severity: Severity;
  notify: string[];
  acts_role: ActsRole;
  params: Params;
}
const draftOf = (r: Rule): Draft => ({
  enabled: r.enabled,
  severity: r.severity,
  notify: [...r.notify],
  acts_role: r.acts_role ?? "supervisor",
  params: structuredClone(r.params),
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Problems with the draft that the engine would also refuse. Checked here so the message is next to the field. */
export function problems(params: Params): string[] {
  const out: string[] = [];
  const check = (k: string, v: unknown) => {
    if (typeof v === "number" && !(Number.isFinite(v) && v >= 0 && v <= 100000))
      out.push(`${paramLabel(k)} must be between 0 and 100000`);
    if ((k.endsWith("_start") || k.endsWith("_end") || k === "at") && typeof v === "string" && !TIME.test(v))
      out.push(`${paramLabel(k)} must be a time like 07:00`);
  };
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) {
      if (v.length < 1 || v.length > 24) out.push(`${paramLabel(k)} needs 1 to 24 rows`);
      for (const row of v) for (const [rk, rv] of Object.entries(row as Params)) check(rk, rv);
    } else check(k, v);
  }
  return out;
}

function Scalar({
  name,
  value,
  disabled,
  onChange,
}: {
  name: string;
  value: unknown;
  disabled: boolean;
  onChange: (v: unknown) => void;
}) {
  const id = `p-${name}-${Math.random().toString(36).slice(2, 7)}`;
  if (typeof value === "boolean") {
    return (
      <label className="check">
        <input type="checkbox" checked={value} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />{" "}
        {paramLabel(name)}
      </label>
    );
  }
  if (typeof value === "number") {
    return (
      <label className="f flush" htmlFor={id}>
        {paramLabel(name)}
        <input
          id={id}
          className="i"
          type="number"
          step="any"
          min={0}
          value={Number.isFinite(value) ? value : ""}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value === "" ? NaN : Number(e.target.value))}
        />
      </label>
    );
  }
  return (
    <label className="f flush" htmlFor={id}>
      {paramLabel(name)}
      <input
        id={id}
        className="i"
        type={TIME.test(String(value)) ? "time" : "text"}
        value={String(value ?? "")}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function ParamsEditor({
  params,
  defaults,
  disabled,
  onChange,
}: {
  params: Params;
  defaults: Params;
  disabled: boolean;
  onChange: (p: Params) => void;
}) {
  const set = (k: string, v: unknown) => onChange({ ...params, [k]: v });
  return (
    <div className="params">
      {Object.entries(params).map(([k, v]) =>
        Array.isArray(v) ? (
          <fieldset key={k} className="rows">
            <legend>{paramLabel(k)}</legend>
            {v.map((row, i) => (
              <div className="row tight rowedit" key={i}>
                {Object.entries(row as Params).map(([rk, rv]) => (
                  <Scalar
                    key={rk}
                    name={rk}
                    value={rv}
                    disabled={disabled}
                    onChange={(nv) =>
                      set(
                        k,
                        v.map((x, j) => (j === i ? { ...(x as Params), [rk]: nv } : x)),
                      )
                    }
                  />
                ))}
                <button
                  type="button"
                  className="q"
                  disabled={disabled || v.length <= 1}
                  onClick={() =>
                    set(
                      k,
                      v.filter((_, j) => j !== i),
                    )
                  }
                  aria-label={`Remove row ${i + 1}`}
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              type="button"
              className="s small-btn"
              disabled={disabled || v.length >= 24}
              onClick={() => set(k, [...v, { ...((v[v.length - 1] as Params) ?? (defaults[k] as Params[])[0] ?? {}) }])}
            >
              Add a row
            </button>
          </fieldset>
        ) : (
          <Scalar key={k} name={k} value={v} disabled={disabled} onChange={(nv) => set(k, nv)} />
        ),
      )}
    </div>
  );
}

function RuleCard({
  rule,
  canEdit,
  result,
  onSaved,
}: {
  rule: Rule;
  canEdit: boolean;
  result: RuleChange | null;
  onSaved: (r: RuleChange) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(rule));
  const action = useAction();
  const base = draftOf(rule);
  const dirty = !same(draft, base);
  const bad = problems(draft.params);
  const changes = describeChange(base, draft);
  const sev = SEVERITY[draft.severity];

  const save = () =>
    void action.run(async () => {
      const patch: RulePatch = {};
      if (draft.enabled !== base.enabled) patch.enabled = draft.enabled;
      if (draft.severity !== base.severity) patch.severity = draft.severity;
      if (!same(draft.notify, base.notify)) patch.notify = draft.notify;
      if (draft.acts_role !== base.acts_role) patch.acts_role = draft.acts_role;
      if (!same(draft.params, base.params)) patch.params = draft.params;
      onSaved(await api.updateRule(rule.id, patch));
    });

  return (
    <article className="c pad rulecard" aria-label={ruleName(rule.id)}>
      <div className="row between">
        <div>
          <h2 className="flush">{ruleName(rule.id)}</h2>
          <p className="muted flush small">{rule.description}</p>
        </div>
        <div className="row tight">
          <Chip tone={sev.tone}>{sev.text}</Chip>
          <Chip tone={draft.enabled ? "green" : "grey"}>{draft.enabled ? "On" : "Off"}</Chip>
          <span className="muted small">version {rule.version}</span>
        </div>
      </div>
      <div className="ruleform">
        <label className="check">
          <input
            type="checkbox"
            checked={draft.enabled}
            disabled={!canEdit}
            onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
          />{" "}
          This rule is switched on
        </label>
        <label className="f flush">
          Severity
          <select
            className="i"
            value={draft.severity}
            disabled={!canEdit}
            onChange={(e) => setDraft({ ...draft, severity: e.target.value as Severity })}
          >
            {(["HIGH", "MEDIUM", "LOW"] as const).map((s) => (
              <option key={s} value={s}>
                {SEVERITY[s].text}
              </option>
            ))}
          </select>
        </label>
        <label className="f flush">
          Who acts on new flags
          <select
            className="i"
            value={draft.acts_role}
            disabled={!canEdit}
            onChange={(e) => setDraft({ ...draft, acts_role: e.target.value as ActsRole })}
          >
            <option value="supervisor">Team supervisor</option>
            <option value="manager">Campaign manager</option>
          </select>
        </label>
        <fieldset className="rows">
          <legend>Tell them by</legend>
          <div className="row tight">
            {CHANNELS.map((c) => (
              <label key={c} className="check">
                <input
                  type="checkbox"
                  disabled={!canEdit || c === "in_app"}
                  checked={c === "in_app" || draft.notify.includes(c)}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      notify: e.target.checked ? [...draft.notify, c] : draft.notify.filter((x) => x !== c),
                    })
                  }
                />{" "}
                {CHANNEL[c]}
              </label>
            ))}
          </div>
        </fieldset>
        <ParamsEditor
          params={draft.params}
          defaults={rule.defaults}
          disabled={!canEdit}
          onChange={(params) => setDraft({ ...draft, params })}
        />
      </div>
      {canEdit && (
        <div className="stack tight">
          {bad.length > 0 && (
            <ul className="note err small list" role="alert">
              {bad.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          )}
          {dirty && bad.length === 0 && (
            <div className="note info small">
              <b>Saving will:</b>
              <ul className="list">
                {changes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
              The rule is checked again straight away: flags that no longer match are marked superseded, and new matches
              are raised. Flags already raised stay with the same person.
            </div>
          )}
          <ErrorNote error={action.error} />
          {result && !dirty && (
            <p className="note ok small" role="status">
              Saved. {num(result.effect.created)} new, {num(result.effect.updated)} updated,{" "}
              {num(result.effect.superseded)} superseded.
            </p>
          )}
          <div className="row tight">
            <button className="b" disabled={!dirty || bad.length > 0 || action.busy} onClick={save}>
              {action.busy ? "Saving…" : "Save changes"}
            </button>
            <button
              className="s"
              disabled={!dirty || action.busy}
              onClick={() => {
                setDraft(draftOf(rule));
                action.setError(null);
              }}
            >
              Discard
            </button>
            <button
              className="q"
              disabled={action.busy || same(draft.params, rule.defaults)}
              onClick={() => setDraft({ ...draft, params: structuredClone(rule.defaults) })}
            >
              Use the standard values
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

export function Rules() {
  const { user } = useSession();
  const { refresh } = useLive();
  const [tick, setTick] = useState(0);
  // Kept here because a saved rule has a new version, which replaces its card and everything the card remembers.
  const [results, setResults] = useState<Record<string, RuleChange>>({});
  const rules = useLoad(() => api.rules(), [], tick);
  const log = useLoad(() => api.configLog(), [], tick);
  const canEdit = user?.role === "manager";

  return (
    <>
      <div className="row between spaced">
        <h1 className="flush">Rules</h1>
        <span className="muted">
          {canEdit
            ? "You can change any rule. Changes apply at once and are recorded."
            : "Read only. Only the campaign manager can change rules."}
        </span>
      </div>
      <ErrorNote error={rules.error} onRetry={() => void rules.reload()} />
      {rules.loading && !rules.data && (
        <div className="c pad">
          <Skeleton lines={5} />
        </div>
      )}
      <div className="stack">
        {rules.data?.map((r) => (
          <RuleCard
            key={`${r.id}-${r.version}`}
            rule={r}
            canEdit={canEdit}
            result={results[r.id] ?? null}
            onSaved={(res) => {
              setResults((all) => ({ ...all, [r.id]: res }));
              setTick((t) => t + 1);
              void refresh();
            }}
          />
        ))}
      </div>
      <section className="c pad gap-above" aria-label="Change log">
        <h2>Recent changes</h2>
        <ErrorNote error={log.error} />
        {log.data && log.data.length === 0 && (
          <Empty title="No rule has been changed yet">Changes to a rule are listed here with who made them.</Empty>
        )}
        {!!log.data?.length && (
          <div className="scroll">
            <table className="t">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Rule</th>
                  <th>By</th>
                  <th>What changed</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {log.data.map((c) => (
                  <tr key={c.id}>
                    <td>{clock(c.ts_sim)}</td>
                    <td>{ruleName(c.rule_id)}</td>
                    <td>{c.actor}</td>
                    <td>
                      <ul className="list flush">
                        {describeChange(c.before, c.after).map((t) => (
                          <li key={t}>{t}</li>
                        ))}
                      </ul>
                    </td>
                    <td className="small">
                      {c.effect
                        ? `${c.effect.created} new, ${c.effect.updated} updated, ${c.effect.superseded} superseded`
                        : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
