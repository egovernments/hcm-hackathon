import React, { Fragment, useCallback, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, TextInput } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import { watchSize } from "../../hooks/reportAssistant/watchSize";
import { measured } from "../../hooks/reportAssistant/measured";
import { FORMATS, PDF_ROW_LIMIT } from "../../services/reportAssistant/files";
import { pageAt, rowsThatFit } from "../../services/reportAssistant/pages";
import { nameOf } from "./format";
import Pager from "./Pager";

const measureToolbar = measured("--ra-tools");
const measureHead = measured("--ra-head");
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
const RowActions = ({ job, choosing, onChoosing, reading, onReading, onAction }) => {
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
        {job.summary && (
          <button type="button" aria-expanded={reading} onClick={() => onReading(!reading)}>
            {t(RA.SUMMARY)}
          </button>
        )}
        {(job.actions || ACTIONS[job.state]).map((action) => (
          <button
            key={action}
            type="button"
            aria-expanded={action === "download" ? choosing : undefined}
            // A file the service built has one type; a sample one asks which to make.
            onClick={() => (action === "download" && !job.format ? onChoosing(!choosing) : onAction(action, job, job.format))}
          >
            {t(ACTION_LABELS[action])}
          </button>
        ))}
      </span>
    </>
  );
};

/**
 * The user's scheduled, running and past reports in pages, with a status filter and a search box. When only
 * the newest are loaded, `counts` has the full number per filter and `onMore(count)` loads up to that many.
 */
const ReportsTable = ({ jobs, counts, onMore, onAction, onCreate, suggestions, onPick, highlight }) => {
  const reveal = useCallback((row) => row?.scrollIntoView({ block: "nearest" }), []);
  const { t } = useTranslation();
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [downloading, setDownloading] = useState("");
  const [reading, setReading] = useState("");
  const [first, setFirst] = useState(0);
  const [size, setSize] = useState(() => rowsThatFit(0, 1));
  const inFilter = (id) => jobs.filter((job) => FILTERS.find((item) => item.id === id).states.includes(job.state));
  const countOf = (id) => counts?.[id] ?? inFilter(id).length;
  const wanted = search.trim().toLowerCase();
  const shown = inFilter(filter).filter((job) => nameOf(job, t).toLowerCase().includes(wanted));
  const total = wanted ? shown.length : Math.max(countOf(filter), shown.length);
  const { from, to } = pageAt(first, size, total);
  const rows = shown.slice(from, to);

  // Names are known here only, so a search needs every report.
  const short = Boolean(onMore) && (Boolean(wanted) || shown.length < to);
  const needed = wanted ? Infinity : to + jobs.length - shown.length;
  useEffect(() => {
    if (short) onMore(needed);
  }, [short, needed, onMore]);

  const place = shown.findIndex((job) => job.id === highlight);
  const placed = useRef(false);
  useEffect(() => {
    if (placed.current || place < 0) return;
    placed.current = true;
    setFirst(place);
  }, [place]);

  // An unseen box as high as the room for rows: it follows the window and everything that is pinned.
  const room = useCallback((box) => {
    if (!box) return undefined;
    return watchSize(box, () => {
      const heights = [...box.parentElement.querySelectorAll("tbody tr:not(.ra-summary)")].map((row) => row.offsetHeight);
      setSize(rowsThatFit(box.offsetHeight, Math.min(...heights)));
    });
  }, []);

  return (
    <section className="ra-panel" aria-label={t(RA.TAB_MY_REPORTS)}>
      <div ref={measureToolbar} className="ra-toolbar">
        <div className="ra-segments">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={filter === item.id}
              onClick={() => {
                setFilter(item.id);
                setFirst(0);
              }}
            >
              {t(item.label)} <span className="ra-count">{countOf(item.id)}</span>
            </button>
          ))}
        </div>
        <div className="ra-search">
          <TextInput
            id="report-search"
            name="report-search"
            placeholder={t(RA.SEARCH_REPORTS)}
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setFirst(0);
            }}
          />
        </div>
        {onCreate && <Button variation="primary" size="medium" label={t(RA.NEW_REPORT)} onClick={onCreate} />}
      </div>
      {/* Headings over no rows say nothing; the message takes their place. */}
      {total === 0 && !short && <p className="ra-empty">{t(RA.NO_REPORTS)}</p>}
      {rows.length > 0 && (
        <table className="ra-jobs">
          <thead ref={measureHead}>
            <tr>
              {[RA.COL_REPORT, RA.COL_FORMAT, RA.COL_STATUS, RA.COL_WHEN, RA.COL_ACTIONS].map((key) => (
                <th key={key} scope="col">
                  {t(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((job) => (
              <Fragment key={job.id}>
                <tr ref={job.id === highlight ? reveal : undefined} className={job.id === highlight ? "ra-row-new" : undefined}>
                  <td>
                    <strong>{nameOf(job, t)}</strong>
                  </td>
                  <td>{FORMATS[job.format?.toLowerCase()] || "–"}</td>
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
                      reading={reading === job.id}
                      onReading={(open) => setReading(open ? job.id : "")}
                      onAction={onAction}
                    />
                  </td>
                </tr>
                {reading === job.id && job.summary && (
                  <tr className="ra-summary">
                    <td colSpan={5}>{job.summary}</td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      {short && (
        <p className="ra-empty" role="status">
          {t(RA.LOADING)}
        </p>
      )}
      {total > 0 && <Pager first={first} size={size} total={total} onFirst={setFirst} />}
      {rows.length > 0 && <div ref={room} className="ra-room" aria-hidden="true" />}
      {jobs.length === 0 && suggestions.length > 0 && (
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
  format: PropTypes.string,
  rows: PropTypes.number,
  when: PropTypes.string,
  whenKey: PropTypes.string,
  summary: PropTypes.string,
});

RowActions.propTypes = {
  job: jobShape.isRequired,
  choosing: PropTypes.bool.isRequired,
  onChoosing: PropTypes.func.isRequired,
  reading: PropTypes.bool.isRequired,
  onReading: PropTypes.func.isRequired,
  onAction: PropTypes.func.isRequired,
};

ReportsTable.propTypes = {
  jobs: PropTypes.arrayOf(jobShape).isRequired,
  counts: PropTypes.objectOf(PropTypes.number),
  onMore: PropTypes.func,
  onAction: PropTypes.func.isRequired,
  onCreate: PropTypes.func,
  suggestions: PropTypes.arrayOf(PropTypes.shape({ name: PropTypes.string })).isRequired,
  onPick: PropTypes.func.isRequired,
  highlight: PropTypes.string,
};

export default ReportsTable;
