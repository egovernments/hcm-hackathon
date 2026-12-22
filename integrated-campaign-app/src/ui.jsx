import { DAY, phaseOf } from "./domain.js";

const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
export const formatDate = (time) => shortDate.format(time);

export function formatAge(months) {
  if (months < 24) return months === 1 ? "1 month" : `${months} months`;
  return `${Math.floor(months / 12)} years`;
}

export const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function phaseText(task, now) {
  const phase = phaseOf(task, now);
  if (phase === "upcoming") return `Starts ${formatDate(task.startDate)}`;
  if (phase === "ended") return `Ended ${formatDate(task.endDate)}`;
  return `Open until ${formatDate(task.endDate)}`;
}

export function ageRange({ projectType: { validMinAge: min, validMaxAge: max } }) {
  if (min == null || max == null) return null;
  return min === 0 ? `Children up to ${max} months` : `Children ${min} to ${max} months`;
}

export function Notice({ tone = "info", title, children, action }) {
  return (
    <div className={`notice notice-${tone}`} role={tone === "error" ? "alert" : "status"}>
      <p className="notice-title">{title}</p>
      {children && <p>{children}</p>}
      {action && <button type="button" className="button secondary" onClick={action.onClick}>{action.label}</button>}
    </div>
  );
}

/** The boundary's tasks on the campaign calendar: when each one runs, and where today falls. */
export function TaskPlan({ project, tasks, now, extra }) {
  const start = new Date(project.startDate).setHours(0, 0, 0, 0);
  const total = new Date(project.endDate).setHours(23, 59, 59, 999) - start;
  const percent = (time) => Math.min(100, Math.max(0, ((time - start) / total) * 100));
  const today = percent(now);
  const inCampaign = now >= start && now <= start + total;
  return (
    <div className="plan">
      <div className="plan-scale" aria-hidden="true">
        <span>{formatDate(project.startDate)}</span>
        <span>{formatDate(project.endDate)}</span>
      </div>
      <ul>
        {tasks.map((task) => {
          const phase = phaseOf(task, now);
          const left = percent(task.startDate);
          return (
            <li key={task.code} className={`plan-task ${phase}`}>
              <div className="plan-head">
                <h3>{task.name}</h3>
                <p className="phase">{phaseText(task, now)}</p>
              </div>
              <div className="track" aria-hidden="true">
                <span className="track-run" style={{ left: `${left}%`, width: `${percent(new Date(task.endDate).setHours(0, 0, 0, 0) + DAY) - left}%` }} />
                {inCampaign && <span className="track-today" style={{ left: `${today}%` }} />}
              </div>
              <div className="plan-foot">
                <span>{ageRange(task)}</span>
                {phase === "open" && extra?.(task)}
              </div>
            </li>
          );
        })}
      </ul>
      {inCampaign && <p className="plan-key" aria-hidden="true"><span className="key-line" /> Today, {formatDate(now)}</p>}
    </div>
  );
}
