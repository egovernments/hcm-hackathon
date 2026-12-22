import { useState } from "react";
import { boundaryName } from "../api.js";
import { daySummary, householdWork, phaseOf } from "../domain.js";
import { Notice, plural, TaskPlan } from "../ui.jsx";

const ORDER = { due: 0, followUp: 1, complete: 2, nothing: 3 };
export function statusText({ status, due, followUp }) {
  if (status === "due") return `${due} to give`;
  if (status === "followUp") return `${followUp} to follow up`;
  return status === "complete" ? "Complete" : "Nothing due";
}

export default function Home({ project, tasks, now, households, open, register, finish }) {
  const [query, setQuery] = useState("");
  const summary = new Map(daySummary(households, tasks, now).map((row) => [row.task.code, row]));
  const anyOpen = tasks.some((task) => phaseOf(task, now) === "open");
  const wanted = query.trim().toLowerCase();
  const rows = households
    .map((household) => ({ household, work: householdWork(household, tasks, now) }))
    .filter(({ household }) => !wanted || [household.landmark, ...household.members.map((m) => m.name)].some((text) => text.toLowerCase().includes(wanted)))
    .sort((a, b) => ORDER[a.work.status] - ORDER[b.work.status] || b.household.createdTime - a.household.createdTime);

  return (
    <div className="columns">
      <section aria-labelledby="plan-title">
        <p className="place">{project.address?.boundaryType}</p>
        <h1 id="plan-title">{boundaryName(project)}</h1>
        {tasks.length
          ? <TaskPlan project={project} tasks={tasks} now={now} extra={(task) => {
              const { given, left } = summary.get(task.code);
              return <span className="counts">{given} given today, {left} left</span>;
            }} />
          : <Notice title="No task is planned for this boundary">Ask your supervisor to check the campaign setup.</Notice>}
      </section>

      <section aria-labelledby="households-title">
        <div className="section-head">
          <h2 id="households-title">Households</h2>
          <button type="button" className="button primary" onClick={register} disabled={!anyOpen}>Register household</button>
        </div>
        {!anyOpen && tasks.length > 0 && <Notice title="No task is open today">Registration and delivery open on the task dates shown in the plan.</Notice>}
        {households.length > 0 && (
          <label className="search">Find a household
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name or landmark" />
          </label>
        )}
        {rows.length > 0 ? (
          <ul className="household-list">
            {rows.map(({ household, work }) => (
              <li key={household.id}>
                <button type="button" onClick={() => open(household.id)}>
                  <span className="household-name"><strong>{household.members[0]?.name ?? "Household"}</strong>
                    <span>{[plural(household.members.length, "person", "people"), household.landmark].filter(Boolean).join(", ")}</span></span>
                  <span className={`status ${work.status}`}>{statusText(work)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty">{wanted ? `No household matches “${query.trim()}”.` : "No household is registered here yet."}</p>
        )}
        <button type="button" className="button secondary wide" onClick={finish}>Finish the day</button>
      </section>
    </div>
  );
}
