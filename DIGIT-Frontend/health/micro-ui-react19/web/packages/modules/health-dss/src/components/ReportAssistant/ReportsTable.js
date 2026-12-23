import React, { useCallback, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, TextInput } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import { FORMATS, PDF_ROW_LIMIT } from "../../services/reportAssistant/files";
import { nameOf } from "./format";

const STATES = {
  scheduled: RA.STATE_SCHEDULED,
  running: RA.STATE_RUNNING,
  done: RA.STATE_DONE,
  failed: RA.STATE_FAILED,
  paused: RA.STATE_PAUSED,
  cancelled: RA.STATE_CANCELLED,
};
const FILTERS = [
  { id: "all", label: RA.FILTER_ALL, states: Object.keys(STATES) },
  { id: "scheduled", label: RA.STATE_SCHEDULED, states: ["scheduled", "paused"] },
  { id: "running", label: RA.STATE_RUNNING, states: ["running"] },
  { id: "history", label: RA.FILTER_HISTORY, states: ["done", "failed", "cancelled"] },
];
const ACTION_LABELS = {
  pause: RA.ACTION_PAUSE,
  resume: RA.ACTION_RESUME,
  cancel: RA.ACTION_CANCEL,
  download: RA.ACTION_DOWNLOAD,
  rerun: RA.ACTION_RUN_AGAIN,
  share: RA.SHARE,
};
const ACTIONS = {
  scheduled: ["pause", "cancel"],
  paused: ["resume", "cancel"],
  running: ["cancel"],
  done: ["download", "rerun"],
  failed: ["rerun"],
  cancelled: ["rerun"],
};

/** The buttons of one row. Download first asks for the file type. */
const RowActions = ({ job, choosing, onChoosing, onAction }) => {
  const { t } = useTranslation();
  return (
    <>
      {choosing && (
        <span className="ra-actions ra-formats">
          {Object.entries(FORMATS)
            .filter(([format]) => format !== "pdf" || job.rows <= PDF_ROW_LIMIT)
            .map(([format, label]) => (
              <button
                key={format}
                type="button"
                onClick={() => {
                  onAction("download", job, format);
                  onChoosing(false);
                }}
              >
                {label}
              </button>
            ))}
        </span>
      )}
      <span className="ra-actions">
        {(job.actions || ACTIONS[job.state]).map((action) => (
          <button
            key={action}
            type="button"
            aria-expanded={action === "download" ? choosing : undefined}
            // A file the service built has one type; a sample one asks which to make.
            onClick={() => (action === "download" && !job.format ? onChoosing(!choosing) : onAction(action, job))}
          >
            {t(ACTION_LABELS[action])}
          </button>
        ))}
      </span>
    </>
  );
};

/** The user's scheduled, running and past reports, with a status filter and a search box. */
const ReportsTable = ({ jobs, onAction, onCreate, suggestions, onPick, highlight }) => {
  const reveal = useCallback((row) => row?.scrollIntoView({ block: "nearest" }), []);
  const { t } = useTranslation();
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [downloading, setDownloading] = useState("");
  const inFilter = (id) => jobs.filter((job) => FILTERS.find((item) => item.id === id).states.includes(job.state));
  const wanted = search.trim().toLowerCase();
  const shown = inFilter(filter).filter((job) => nameOf(job, t).toLowerCase().includes(wanted));

  return (
    <section className="ra-panel" aria-label={t(RA.TAB_MY_REPORTS)}>
      <div className="ra-toolbar">
        <div className="ra-segments">
          {FILTERS.map((item) => (
            <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
              {t(item.label)} <span className="ra-count">{inFilter(item.id).length}</span>
            </button>
          ))}
        </div>
        <div className="ra-search">
          <TextInput
            id="report-search"
            name="report-search"
            placeholder={t(RA.SEARCH_REPORTS)}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <Button variation="primary" size="medium" label={t(RA.NEW_REPORT)} onClick={onCreate} />
      </div>
      {/* Headings over no rows say nothing; the message takes their place. */}
      {shown.length === 0 ? (
        <p className="ra-empty">{t(RA.NO_REPORTS)}</p>
      ) : (
        <table className="ra-jobs">
          <thead>
            <tr>
              {[RA.COL_REPORT, RA.COL_STATUS, RA.COL_WHEN, RA.COL_ACTIONS].map((key) => (
                <th key={key} scope="col">
                  {t(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((job) => (
              <tr key={job.id} ref={job.id === highlight ? reveal : undefined} className={job.id === highlight ? "ra-row-new" : undefined}>
                <td>
                  <strong>{nameOf(job, t)}</strong>
                  {/* Only summaries with a figure to report have findings. */}
                  {job.findings && (
                    <details className="ra-how" open={job.id === highlight || undefined}>
                      <summary>{t(RA.SUMMARY)}</summary>
                      <ul>
                        {job.findings.map((finding) => (
                          <li key={finding}>{finding}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                </td>
                <td>
                  <span className={`ra-status ra-status-${job.state}`}>{t(STATES[job.state])}</span>
                  {job.state === "running" && <span className="ra-progress" aria-hidden="true" />}
                </td>
                <td>{job.whenKey ? t(job.whenKey) : job.when}</td>
                <td>
                  <RowActions
                    job={job}
                    choosing={downloading === job.id}
                    onChoosing={(open) => setDownloading(open ? job.id : "")}
                    onAction={onAction}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {jobs.length === 0 && (
        <div className="ra-suggestions">
          <p>{t(RA.START_WITH)}</p>
          {suggestions.map((choice) => (
            <Button key={choice.name} variation="secondary" size="medium" label={choice.name} onClick={() => onPick(choice)} />
          ))}
        </div>
      )}
    </section>
  );
};

const jobShape = PropTypes.shape({
  id: PropTypes.string,
  name: PropTypes.string,
  nameKey: PropTypes.string,
  state: PropTypes.string,
  rows: PropTypes.number,
  when: PropTypes.string,
  whenKey: PropTypes.string,
  findings: PropTypes.arrayOf(PropTypes.string),
});

RowActions.propTypes = {
  job: jobShape.isRequired,
  choosing: PropTypes.bool.isRequired,
  onChoosing: PropTypes.func.isRequired,
  onAction: PropTypes.func.isRequired,
};

ReportsTable.propTypes = {
  jobs: PropTypes.arrayOf(jobShape).isRequired,
  onAction: PropTypes.func.isRequired,
  onCreate: PropTypes.func.isRequired,
  suggestions: PropTypes.arrayOf(PropTypes.shape({ name: PropTypes.string })).isRequired,
  onPick: PropTypes.func.isRequired,
  highlight: PropTypes.string,
};

export default ReportsTable;
