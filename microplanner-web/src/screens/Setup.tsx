import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api/client";
import { go } from "../route";
import { ErrorNote, NotYet, useAction, useLoad } from "../components/ui";

export function Setup() {
  const templates = useLoad(() => api.templates(), []);
  const [name, setName] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [area, setArea] = useState("");
  const action = useAction();

  useEffect(() => {
    if (!templateId && templates.data?.[0]) setTemplateId(templates.data[0].id);
  }, [templates.data, templateId]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const plan = await action.run(() =>
      api.createMicroplan({ name: name.trim(), campaign_template_id: templateId, boundary_code: area.trim() }),
    );
    if (plan) go({ page: "plan", id: plan.id, step: "files" });
  };

  return (
    <div className="cols">
      <form className="main" onSubmit={submit} style={{ maxWidth: 640 }}>
        <h1>New microplan</h1>
        <p className="lead">Three things to start. You can change the numbers later.</p>
        <div className="c pad">
          <label className="f">
            Name
            <input
              className="i"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={200}
              required
              placeholder="LLIN 2026 – Test District"
            />
          </label>
          <label className="f">
            Campaign
            <span className="hint">Sets the fields, rates and formulas of the plan.</span>
            <select className="i" value={templateId} onChange={(e) => setTemplateId(e.target.value)} required>
              {templates.data?.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label} (v{t.version})
                </option>
              ))}
            </select>
          </label>
          <label className="f">
            Area (HCM boundary code)
            <span className="hint">The district the plan covers, as HCM names it, e.g. TST_DIST.</span>
            <input
              className="i"
              value={area}
              onChange={(e) => setArea(e.target.value)}
              required
              pattern="[A-Za-z0-9_.:\-]+"
              maxLength={64}
              placeholder="TST_DIST"
            />
          </label>
          <ErrorNote error={action.error ?? templates.error} />
          <button className="b" disabled={action.busy || !templateId}>
            {action.busy ? "Creating…" : "Create and add files"}
          </button>
        </div>
      </form>
      <aside className="side stack">
        <NotYet title="Pick the area from a list or map">
          The backend checks the code against HCM when the plan is created, but has no endpoint to browse the boundary
          tree before a plan exists.
        </NotYet>
        <NotYet title="Strategy defaults from the last campaign">
          Rates come from the campaign template. You can change them on the plan screen. Past-campaign defaults are not
          stored yet.
        </NotYet>
      </aside>
    </div>
  );
}
