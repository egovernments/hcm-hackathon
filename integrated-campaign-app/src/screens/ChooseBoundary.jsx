import { boundaryName } from "../api.js";
import { tasksOf } from "../domain.js";
import { Notice, phaseText } from "../ui.jsx";

export default function ChooseBoundary({ projects, now, onChoose }) {
  if (!projects.length) {
    return <Notice title="No campaign is assigned to you">Ask your supervisor to add you to a boundary, then sign in again.</Notice>;
  }
  return (
    <div className="narrow">
      <h1>Where are you working today?</h1>
      <ul className="choices">
        {projects.map((project) => (
          <li key={project.id}>
            <button type="button" onClick={() => onChoose(project)}>
              <strong>{boundaryName(project)}</strong>
              {tasksOf(project).map((task) => <span key={task.code}>{task.name}. {phaseText(task, now)}</span>)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
