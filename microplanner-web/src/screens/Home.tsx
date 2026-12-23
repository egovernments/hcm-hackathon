import { useMemo } from "react";
import { api } from "../api/client";
import type { Dashboard, Microplan } from "../api/types";
import { go } from "../route";
import { Chip, ErrorNote, Spinner, useLoad } from "../components/ui";
import { formatNumber, plural, STATUS_LABEL, when } from "../labels";
import { AttentionChip, SourceCell } from "./plan/Overview";

const BUILT = new Set(["issue_review", "final"]);

export function Home() {
  const plans = useLoad(() => api.microplans(), []);
  const templates = useLoad(() => api.templates(), []);
  // The same array between renders, so the overview below loads once and not on every render.
  const built = useMemo(() => plans.data?.filter((p) => BUILT.has(p.status)) ?? null, [plans.data]);
  const templateName = (id: string) => templates.data?.find((t) => t.id === id)?.label ?? "";

  return (
    <>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 28 }}>
        <h1>Campaign planning</h1>
        <button className="b" onClick={() => go({ page: "new" })}>
          + New microplan
        </button>
      </div>
      <ErrorNote error={plans.error} />
      {plans.loading && !plans.data && <Spinner label="Loading your microplans…" />}
      {plans.data?.length === 0 && (
        <div className="c pad" style={{ textAlign: "center" }}>
          <h2>No microplans yet</h2>
          <p className="muted">Start one: pick the area and campaign, then upload the files from the field.</p>
          <button className="b" onClick={() => go({ page: "new" })}>
            Start a microplan
          </button>
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(330px, 100%), 1fr))", gap: 20 }}>
        {plans.data?.map((p) => {
          const status = STATUS_LABEL[p.status] ?? { text: p.status, tone: "grey" as const };
          return (
            <button
              key={p.id}
              className="c"
              onClick={() => go({ page: "plan", id: p.id, step: null })}
              style={{
                padding: 24,
                display: "flex",
                flexDirection: "column",
                gap: 6,
                minHeight: 200,
                textAlign: "left",
              }}
            >
              <span className="spaced-small">
                <Chip tone={status.tone}>{status.text}</Chip>
              </span>
              <span style={{ fontSize: 21, fontWeight: 700, lineHeight: 1.25 }}>{p.name}</span>
              <span>
                {p.boundary_name} <span className="muted">({p.boundary_type})</span>
              </span>
              <span className="muted">{templateName(p.campaign_template_id)}</span>
              <span className="muted small" style={{ marginTop: "auto", paddingTop: 14 }}>
                Last change {when(p.updated_at)}
              </span>
            </button>
          );
        })}
      </div>
      {built && <Districts plans={built} />}
    </>
  );
}

/** Every built plan's district next to the outside sources: which district needs someone first. */
function Districts({ plans }: { plans: Microplan[] }) {
  const boards = useLoad(
    () => Promise.all(plans.map((p) => api.dashboard(p.id).then((d): [Microplan, Dashboard] => [p, d]))),
    [plans],
  );
  if (!plans.length) return null;
  const order: Record<string, number> = { act: 0, check: 1, fine: 2 };
  const rows = [...(boards.data ?? [])].sort(
    ([, a], [, b]) => (order[a.total.attention] ?? 3) - (order[b.total.attention] ?? 3),
  );
  return (
    <div className="c pad gap-above-lg">
      <h2 className="flush">Districts overview</h2>
      <p className="muted small sub">
        Each plan's district next to last campaign's households, WorldPop and the buildings. Those that need someone
        come first.
      </p>
      <ErrorNote error={boards.error} />
      {!boards.data && !boards.error && <Spinner label="Comparing the districts…" />}
      {boards.data && (
        <div className="scroll">
          <table className="t">
            <thead>
              <tr>
                <th>Plan</th>
                <th>Needs</th>
                <th className="r">People</th>
                <th className="r">Last campaign</th>
                <th className="r">WorldPop</th>
                <th className="r">Buildings → people</th>
                <th className="r">Areas to act on</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([plan, board]) => {
                const t = board.total;
                const acting = board.areas.filter((a) => a.attention === "act").length;
                return (
                  <tr key={plan.id}>
                    <th scope="row">
                      <button className="q nowrap" onClick={() => go({ page: "plan", id: plan.id, step: "plan" })}>
                        {plan.name}
                      </button>
                      <div className="muted small">{plan.boundary_name}</div>
                    </th>
                    <td>
                      <AttentionChip attention={t.attention} />
                      {t.reasons.length > 0 && <div className="muted small">{t.reasons.join(" · ")}</div>}
                    </td>
                    <td className="r">{formatNumber(t.people)}</td>
                    <td className="r">
                      <SourceCell source={t.registered} limit={board.gap_limit_percent} />
                    </td>
                    <td className="r">
                      <SourceCell source={t.worldpop} limit={board.gap_limit_percent} />
                    </td>
                    <td className="r">
                      {t.buildings === null ? (
                        <span className="muted">—</span>
                      ) : (
                        <>
                          {formatNumber(t.buildings)} →{" "}
                          <SourceCell source={t.building_people} limit={board.gap_limit_percent} />
                        </>
                      )}
                    </td>
                    <td className="r">{acting ? plural(acting, "area") : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
