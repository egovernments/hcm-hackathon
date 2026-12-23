import PropTypes from "prop-types";
import { useState } from "react";
import { TextInput } from "../ui";
import { FORMATS, PDF_ROW_LIMIT } from "./files";

const STATES = { scheduled: "Scheduled", running: "In progress", done: "Completed", failed: "Failed", paused: "Paused" };
const FILTERS = [
  { id: "all", label: "All", states: Object.keys(STATES) },
  { id: "scheduled", label: "Scheduled", states: ["scheduled", "paused"] },
  { id: "running", label: "In progress", states: ["running"] },
  { id: "history", label: "History", states: ["done", "failed"] },
];
const ACTIONS = {
  scheduled: ["Pause", "Cancel"],
  paused: ["Resume", "Cancel"],
  running: ["Cancel"],
  done: ["Download", "Run again"],
  failed: ["Run again"],
};

/** The user's scheduled, running and past reports. */
const ReportsTable = ({ jobs, onAction }) => {
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [downloading, setDownloading] = useState("");
  const inFilter = (id) => jobs.filter((job) => FILTERS.find((item) => item.id === id).states.includes(job.state));
  const shown = inFilter(filter).filter((job) => job.name.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <section className="ra-panel ra-reports" aria-label="My reports">
      <div className="ra-toolbar">
        <div className="ra-segments">
          {FILTERS.map((item) => (
            <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
              {item.label} <span className="ra-count">{inFilter(item.id).length}</span>
            </button>
          ))}
        </div>
        <div className="ra-search">
          <TextInput
            id="report-search"
            name="report-search"
            placeholder="Search by report name"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      </div>
      <table className="ra-jobs">
        <thead>
          <tr>
            <th scope="col">Report</th>
            <th scope="col">Status</th>
            <th scope="col">When</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((job) => (
            <tr key={job.id}>
              <td data-label="Report">
                <strong>{job.name}</strong>
                <span className="ra-note">{job.campaign}</span>
              </td>
              <td data-label="Status">
                <span className={`ra-status ra-status-${job.state}`}>{STATES[job.state]}</span>
              </td>
              <td data-label="When">{job.when}</td>
              <td data-label="Actions">
                {downloading === job.id && (
                  <span className="ra-actions ra-formats">
                    {Object.entries(FORMATS)
                      .filter(([value]) => value !== "pdf" || job.rows <= PDF_ROW_LIMIT)
                      .map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => {
                            onAction("Download", job, value);
                            setDownloading("");
                          }}
                        >
                          {label}
                        </button>
                      ))}
                  </span>
                )}
                <span className="ra-actions">
                  {ACTIONS[job.state].map((action) => (
                    <button
                      key={action}
                      type="button"
                      aria-expanded={action === "Download" ? downloading === job.id : undefined}
                      onClick={() => (action === "Download" ? setDownloading(downloading === job.id ? "" : job.id) : onAction(action, job))}
                    >
                      {action}
                    </button>
                  ))}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {shown.length === 0 && <p className="ra-empty">No reports here yet.</p>}
    </section>
  );
};

ReportsTable.propTypes = {
  jobs: PropTypes.arrayOf(
    PropTypes.shape({ id: PropTypes.string, name: PropTypes.string, campaign: PropTypes.string, state: PropTypes.string, when: PropTypes.string }),
  ).isRequired,
  onAction: PropTypes.func.isRequired,
};

export default ReportsTable;
