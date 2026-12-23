import React, { useCallback, useEffect, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { saveBlob } from "../../../services/reportAssistant/files";
import { ACTIVE_STATUSES, labelOf } from "../../../services/reportAssistant/reportSpec";
import ErrorNote from "./ErrorNote";

const POLL_MS = 3000;
const STATUSES = {
  QUEUED: ["scheduled", RA.STATE_QUEUED],
  RUNNING: ["running", RA.STATE_RUNNING],
  COMPLETED: ["done", RA.STATE_DONE],
  FAILED: ["failed", RA.STATE_FAILED],
  CANCELLED: ["paused", RA.STATE_CANCELLED],
};

/** The user's reports in this campaign, followed until none is waiting or running. */
const RunsTable = ({ client, context, onCreate }) => {
  const { t, i18n } = useTranslation();
  const [runs, setRuns] = useState(null);
  const [error, setError] = useState(null);
  const {
    data,
    error: loadError,
    reload,
  } = useLoad(useCallback(() => client.runs(context.tenantId, context.contextId), [client, context.tenantId, context.contextId]));

  // The rows stay on screen while the next answer is on its way.
  useEffect(() => {
    if (data) setRuns(data.runs);
  }, [data]);

  useEffect(() => {
    if (!data?.runs.some((run) => ACTIVE_STATUSES.includes(run.status))) return undefined;
    const timer = setTimeout(reload, POLL_MS);
    return () => clearTimeout(timer);
  }, [data, reload]);

  const act = async (action) => {
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(failure);
    }
  };

  const download = (run) =>
    act(async () => {
      const { files } = await client.download(context.tenantId, run.id);
      for (const file of files) saveBlob(file.fileName, await client.file(file.downloadPath));
    });

  const cancel = (run) =>
    act(async () => {
      await client.cancel(context.tenantId, run.id);
      reload();
    });

  return (
    <section className="ra-panel" aria-label={t(RA.TAB_MY_REPORTS)}>
      <div className="ra-toolbar">
        <Button variation="primary" size="medium" label={t(RA.NEW_REPORT)} onClick={onCreate} />
        <Button variation="secondary" size="medium" label={t(RA.REFRESH)} onClick={reload} />
      </div>
      <ErrorNote error={loadError} onRetry={reload} />
      <ErrorNote error={error} />
      {!runs && !loadError && <p role="status">{t(RA.LOADING)}</p>}
      {runs && !runs.length && <p className="ra-empty">{t(RA.NO_REPORTS)}</p>}
      {runs?.length > 0 && (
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
            {runs.map((run) => {
              const [style, label] = STATUSES[run.status] || ["paused", run.status];
              return (
                <tr key={run.id}>
                  <td>
                    <strong>{labelOf(t, run.templateCode)}</strong> {run.format}
                  </td>
                  <td>
                    <span className={`ra-status ra-status-${style}`}>{t(label)}</span>
                    {run.status === "RUNNING" && <span className="ra-progress" aria-hidden="true" />}
                    {run.failureReason && <p className="ra-note">{run.failureReason}</p>}
                  </td>
                  <td>{new Date(run.createdAt).toLocaleString((i18n.language || "en").replace("_", "-"))}</td>
                  <td>
                    <span className="ra-actions">
                      {run.status === "COMPLETED" && (
                        <button type="button" onClick={() => download(run)}>
                          {t(RA.ACTION_DOWNLOAD)}
                        </button>
                      )}
                      {ACTIVE_STATUSES.includes(run.status) && !run.cancelRequested && (
                        <button type="button" onClick={() => cancel(run)}>
                          {t(RA.ACTION_CANCEL)}
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
};

RunsTable.propTypes = {
  client: PropTypes.shape({ runs: PropTypes.func, cancel: PropTypes.func, download: PropTypes.func, file: PropTypes.func }).isRequired,
  context: PropTypes.shape({ tenantId: PropTypes.string, contextId: PropTypes.string }).isRequired,
  onCreate: PropTypes.func.isRequired,
};

export default RunsTable;
