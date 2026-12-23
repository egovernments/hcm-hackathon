import { boundaryName } from "../api.js";
import { daySummary, householdWork, phaseOf } from "../domain.js";
import { formatDate, Notice, plural } from "../ui.jsx";
import { statusText } from "./Home.jsx";

export default function Summary({ project, tasks, now, households, goHome, open, signOut }) {
  const rows = daySummary(households, tasks, now).filter((row) => phaseOf(row.task, now) === "open");
  const remaining = households.map((household) => ({ household, work: householdWork(household, tasks, now) })).filter(({ work }) => work.due + work.followUp > 0);
  return (
    <div className="narrow">
      <button type="button" className="link back" onClick={goHome}>Back to households</button>
      <h1>{boundaryName(project)}, {formatDate(now)}</h1>
      {rows.length ? (
        <table className="summary">
          <caption>Work done today, by task</caption>
          <thead><tr><th scope="col">Task</th><th scope="col">Given</th><th scope="col">Not given</th><th scope="col">Left</th></tr></thead>
          <tbody>{rows.map(({ task, given, notGiven, left }) => (
            <tr key={task.code}><th scope="row">{task.name}</th><td>{given}</td><td>{notGiven}</td><td>{left}</td></tr>
          ))}</tbody>
        </table>
      ) : <Notice title="No task was open today" />}

      {remaining.length > 0 ? (
        <section aria-labelledby="remaining">
          <h2 id="remaining">{plural(remaining.length, "household")} to go back to</h2>
          <ul className="household-list">
            {remaining.map(({ household, work }) => (
              <li key={household.id}><button type="button" onClick={() => open(household.id)}>
                <span className="household-name"><strong>{household.members[0]?.name}</strong><span>{household.landmark}</span></span>
                <span className={`status ${work.status}`}>{statusText(work)}</span>
              </button></li>
            ))}
          </ul>
        </section>
      ) : rows.length > 0 && <Notice tone="success" title="Every registered household is finished" />}
      <div className="actions">
        <p className="muted">All records are saved on the server.</p>
        <button type="button" className="button primary" onClick={signOut}>Finish and sign out</button>
      </div>
    </div>
  );
}
