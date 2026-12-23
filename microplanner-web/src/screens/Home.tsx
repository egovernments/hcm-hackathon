import { api } from "../api/client";
import { go } from "../route";
import { Chip, ErrorNote, NotYet, Spinner, useLoad } from "../components/ui";
import { STATUS_LABEL, when } from "../labels";

export function Home() {
  const plans = useLoad(() => api.microplans(), []);
  const templates = useLoad(() => api.templates(), []);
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
      <div style={{ marginTop: 32 }}>
        <NotYet title="Districts overview (denominator dashboard)">
          Comparing each area with WorldPop, the golden set and rooftops needs the outside-source layer (Layer 6). The
          plan already lists <code>reference_sources</code>, but nothing is computed from them yet.
        </NotYet>
      </div>
    </>
  );
}
