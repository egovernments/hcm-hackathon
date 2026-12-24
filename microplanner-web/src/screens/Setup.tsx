import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api/client";
import type { AreaFound, DataSource, MasterData } from "../api/types";
import { AreaPicker } from "../components/AreaPicker";
import { go } from "../route";
import { ErrorNote, NotYet, useAction, useLoad } from "../components/ui";

const SOURCES: { source: DataSource; title: string; text: string }[] = [
  {
    source: "files",
    title: "I have the files",
    text: "Excel or CSV lists from the districts. Next you add them and we read them.",
  },
  {
    source: "collect",
    title: "Collect from the field",
    text: "Next you make a form and choose one person for each health area. They fill it in by a link.",
  },
];

export function Setup({ source, onSource }: { source: DataSource; onSource: (source: DataSource) => void }) {
  const templates = useLoad(() => api.templates(), []);
  const figures = useLoad(() => api.masterDataList(), []);
  const [name, setName] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [figuresId, setFiguresId] = useState("");
  const [area, setArea] = useState<AreaFound | null>(null);
  const action = useAction();

  useEffect(() => {
    if (!templateId && templates.data?.[0]) setTemplateId(templates.data[0].id);
  }, [templates.data, templateId]);
  useEffect(() => {
    if (!figuresId && figures.data?.[0]) setFiguresId(figures.data[0].id);
  }, [figures.data, figuresId]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!area) return;
    const plan = await action.run(() =>
      api.createMicroplan({
        name: name.trim(),
        campaign_template_id: templateId,
        boundary_code: area.code,
        master_data_id: figuresId || null,
        data_source: source,
      }),
    );
    if (plan) go({ page: "plan", id: plan.id, step: source === "collect" ? "form" : "files" });
  };

  return (
    <div className="cols">
      <form className="main" onSubmit={submit} style={{ maxWidth: 640 }}>
        <h1>New microplan</h1>
        <p className="lead">Four things to start. You can change the numbers later.</p>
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
          <StandardFigures list={figures.data} value={figuresId} onChange={setFiguresId} />
          <div className="f">
            <span id="area-label">Area</span>
            <span className="hint">The district or health zone the plan covers, as HCM has it.</span>
            <AreaPicker value={area} onChange={setArea} />
          </div>
          <fieldset className="f choices">
            <legend>Where do the numbers come from?</legend>
            {SOURCES.map((s) => (
              <label key={s.source} className={`choice ${s.source === source ? "on" : ""}`}>
                <input type="radio" name="source" checked={s.source === source} onChange={() => onSource(s.source)} />
                <span>
                  <strong>{s.title}</strong>
                  <span className="muted small block">{s.text}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <ErrorNote error={action.error ?? templates.error ?? figures.error} />
          <button className="b" disabled={action.busy || !templateId || !area}>
            {action.busy ? "Creating…" : source === "collect" ? "Create and make the form" : "Create and add files"}
          </button>
        </div>
      </form>
      <aside className="side stack">
        <NotYet title="Strategy defaults from the last campaign">
          Rates come from the campaign template and the standard figures. You can change them on the plan screen.
          Past-campaign defaults are not stored yet.
        </NotYet>
      </aside>
    </div>
  );
}

/** The standard figures the plan starts from: shown when there is one, a choice only when there are more. */
function StandardFigures({
  list,
  value,
  onChange,
}: {
  list: MasterData[] | null;
  value: string;
  onChange: (id: string) => void;
}) {
  if (!list) return null;
  const chosen = list.find((m) => m.id === value);
  return (
    <div className="f">
      <span id="figures-label">Standard figures</span>
      <span className="hint">
        Work per area type, vehicles and costs. The plan keeps its own copy; you can change it later.{" "}
        <button type="button" className="q small" onClick={() => go({ page: "masterData" })}>
          See them
        </button>
      </span>
      {list.length === 0 ? (
        <span className="muted">None on this server: the plan will have no cost.</span>
      ) : list.length === 1 ? (
        <strong>
          {chosen?.label} (v{chosen?.version}, {chosen?.currency})
        </strong>
      ) : (
        <select className="i" aria-labelledby="figures-label" value={value} onChange={(e) => onChange(e.target.value)}>
          {list.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label} (v{m.version}, {m.currency})
            </option>
          ))}
        </select>
      )}
      {chosen?.note && <span className="muted small">{chosen.note}</span>}
    </div>
  );
}
