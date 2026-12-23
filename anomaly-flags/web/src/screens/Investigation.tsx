// The investigation of one flag, as the engine stored it. It shows only what GET /investigation returns and never adds evidence
// or explanations of its own. The checks come first on the page, the explanations and their facts further down.
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "../api/client";
import type { Investigation } from "../api/types";
import { Chip, Disclosure, ErrorNote, Skeleton, Spinner, useAction } from "../components/ui";
import { clock } from "../lib/format";
import { AI_WHY, CATEGORY, FALLBACK_WHY, LIKELIHOOD } from "../labels";

const SOURCE: Record<string, string> = { rules: "Rule-based", llm: "AI-assisted" };

export function useInvestigation(flagId: number) {
  const [data, setData] = useState<Investigation | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [cooldown, setCooldown] = useState(0);
  const regen = useAction();
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const next = await api.investigation(flagId);
      if (!alive.current) return;
      setData(next);
      setError(null);
      setCooldown(next.regenerate.reason === "cooldown" ? (next.regenerate.retry_after_seconds ?? 0) : 0);
    } catch (e) {
      if (alive.current) setError(e);
    }
  }, [flagId]);

  useEffect(() => {
    alive.current = true;
    setData(null);
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  // While a run is pending, ask again every 1.5 seconds.
  useEffect(() => {
    if (data?.state !== "pending") return;
    const t = window.setInterval(() => void load(), 1500);
    return () => window.clearInterval(t);
  }, [data?.state, load]);

  // Count the cooldown down locally; ask again when it ends.
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => {
      if (cooldown <= 1) void load();
      setCooldown((c) => Math.max(0, c - 1));
    }, 1000);
    return () => window.clearTimeout(t);
  }, [cooldown, load]);

  const regenerate = (ai = false) =>
    void regen.run(async () => {
      try {
        await api.regenerate(flagId, ai);
      } catch (e) {
        if (e instanceof ApiError && e.status === 429 && e.retryAfter) setCooldown(e.retryAfter);
        throw e;
      }
      await load();
    });

  return { data, error, load, cooldown, regenerate, regen };
}
type Inv = ReturnType<typeof useInvestigation>;

/** What to check first: the engine's recommended checks, numbered. */
export function Checks({ inv }: { inv: Inv }) {
  const { data, error } = inv;
  const checks = data?.investigation?.result.next_checks ?? [];
  if (data && data.state !== "pending" && checks.length === 0) return null;
  if (!data && error) return null; // the explanation card below shows the error
  return (
    <section className="c pad" aria-label="What to check first">
      <h2>What to check first</h2>
      {!data ? (
        <Skeleton lines={3} />
      ) : checks.length === 0 ? (
        <Spinner label="Preparing the checks from the evidence…" />
      ) : (
        <ol className="checks">
          {checks.map((c, i) => (
            <li key={i}>
              <span className="num" aria-hidden="true">
                {i + 1}
              </span>
              <div>
                <b>{c.check}</b>
                <div className="muted small">{c.how}</div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function FactChips({ ids, onPick }: { ids?: string[]; onPick: (id: string) => void }) {
  return (
    <>
      {ids?.map((id) => (
        <button key={id} type="button" className="chip" title={`Show fact ${id}`} onClick={() => onPick(id)}>
          {id}
        </button>
      ))}
    </>
  );
}

export function Explanations({ inv: hook }: { inv: Inv }) {
  const { data, error, load, cooldown, regenerate, regen } = hook;
  const [highlight, setHighlight] = useState<string | null>(null);
  const inv = data?.investigation ?? null;
  const r = inv?.result;
  const reason =
    String(inv?.fallback_reason ?? r?.fallback_reason ?? "")
      .split(":")[0]
      ?.trim() ?? "";

  const pick = (id: string) => {
    setHighlight(id);
    const el = document.getElementById(`fact-${id}`);
    el?.closest("details")?.setAttribute("open", "");
    el?.scrollIntoView({ block: "center" });
  };

  return (
    <section className="c pad" aria-label="What could explain it">
      <h2>What could explain it</h2>
      <p className="muted small">Suggestions from the evidence, not a finding. Nothing here is verified; you decide.</p>
      {!data && !error && <Skeleton lines={4} />}
      {!data && error ? <ErrorNote error={error} onRetry={() => void load()} /> : null}
      {data?.state === "disabled" && (
        <p className="note">Investigations are switched off on this server. The evidence above is still complete.</p>
      )}
      {data?.state === "none" && <p className="muted">No investigation has been run for this flag yet.</p>}
      {data?.state === "pending" && <Spinner label="Preparing the investigation from the evidence…" />}
      {data?.state === "failed" && (
        <p className="note err" role="alert">
          The investigation could not be produced.{" "}
          {data.regenerate.allowed ? "Try running it again." : "Ask the responsible supervisor to run it again."}
        </p>
      )}
      {inv?.source === "llm" && (
        <p className="note small">
          <b>Written with AI</b> from the numbered facts below, and checked against them by the engine. It can still be
          wrong, so speak to the worker before you decide.
        </p>
      )}
      {inv?.status === "DONE" && reason.startsWith("ai_") && (
        <p className="note small">
          <b>This is the rule-based explanation.</b> The AI one could not be used because{" "}
          {AI_WHY[reason] ?? "of a problem with the AI service"}.
        </p>
      )}
      {inv?.status === "FALLBACK" && (
        <p className="note small">
          <b>Basic checklist only.</b> A full explanation could not be produced because{" "}
          {FALLBACK_WHY[reason] ?? "of an unspecified reason"}. Use the checks and the evidence above.
        </p>
      )}
      {!!r?.hypotheses?.length && (
        <ul className="hyps">
          {r.hypotheses.map((h) => (
            <li key={h.id}>
              <div className="row tight">
                <b>{h.label}</b>
                <span className="muted small">{LIKELIHOOD[h.likelihood] ?? "Likelihood unknown"}</span>
                <span className="muted small">{CATEGORY[h.category]?.text ?? ""}</span>
              </div>
              <p>{h.text}</p>
              <div className="small muted">
                {!!h.supports?.length && (
                  <>
                    For: <FactChips ids={h.supports} onPick={pick} />
                  </>
                )}{" "}
                {!!h.contradicts?.length && (
                  <>
                    Against: <FactChips ids={h.contradicts} onPick={pick} />
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {inv && r && (
        <Disclosure summary="The facts behind this">
          {r.summary?.text && <p>{r.summary.text}</p>}
          <ol className="facts">
            {inv.facts.map((f) => (
              <li key={f.id} id={`fact-${f.id}`} className={highlight === f.id ? "hl" : ""}>
                <b>{f.id}</b> {f.statement}
                {f.source?.table && (
                  <div className="small muted">
                    Source: {f.source.table}
                    {typeof f.source.row_count === "number" ? ` (${f.source.row_count} rows)` : ""}
                    {f.source.filter ? `, ${f.source.filter}` : ""}
                  </div>
                )}
              </li>
            ))}
          </ol>
          {!!r.missing_data?.length && (
            <>
              <h3>What we do not know</h3>
              <ul className="list">
                {r.missing_data.map((m) => (
                  <li key={m.id}>{m.text}</li>
                ))}
              </ul>
            </>
          )}
          {!!r.caveats?.length && (
            <>
              <h3>Please note</h3>
              <ul className="list">
                {r.caveats.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </>
          )}
          <h3>Versions</h3>
          <ul className="list">
            {(data?.versions.length ? data.versions : [inv]).map((v) => (
              <li key={v.version}>
                Version {v.version}, {clock(v.created_sim)}. {SOURCE[v.source ?? ""] ?? "No result"},{" "}
                {v.status === "DONE" ? "complete" : v.status === "FALLBACK" ? "basic checklist" : "failed"}
                {v.version === inv.version ? " " : ""}
                {v.version === inv.version && <Chip>shown</Chip>}
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
      <ErrorNote error={regen.error} />
      {data?.enabled && data.regenerate.reason !== "not_owner" && (
        <div className="row tight gap-small">
          <button
            className="s"
            disabled={!data.regenerate.allowed || cooldown > 0 || regen.busy}
            onClick={() => regenerate()}
          >
            {cooldown > 0 ? `Run again in ${cooldown}s` : regen.busy ? "Asking…" : "Run again"}
          </button>
          {data.ai_available && (
            <button
              className="s"
              disabled={!data.regenerate.allowed || cooldown > 0 || regen.busy}
              onClick={() => regenerate(true)}
            >
              Explain with AI
            </button>
          )}
        </div>
      )}
    </section>
  );
}
