import React, { useCallback, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import useDesktopPermission from "../../../hooks/reportAssistant/useDesktopPermission";
import useInbox from "../../../hooks/reportAssistant/useInbox";
import usePolled from "../../../hooks/reportAssistant/usePolled";
import { saveBlob } from "../../../services/reportAssistant/files";
import { notificationRows, runToOutageJob } from "../../../services/reportAssistant/liveData";
import { ACTIVE_STATUSES } from "../../../services/reportAssistant/reportSpec";
import NotificationBell from "../NotificationBell";
import ReportsTable from "../ReportsTable";
import ErrorNote from "./ErrorNote";

const RUN_POLL_MS = 3000;
const runDelay = ({ runs }) => (runs.some((run) => ACTIVE_STATUSES.includes(run.status)) ? RUN_POLL_MS : 0);

/** What the page can still show while the campaigns cannot load: the inbox and the user's reports of every campaign. */
const OutageView = ({ client, tenantId, heading }) => {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || "en_IN";
  const [highlight, setHighlight] = useState("");
  const [failure, setFailure] = useState(null);
  const reports = usePolled(
    useCallback(() => client.runs(tenantId), [client, tenantId]),
    runDelay,
  );
  const inbox = useInbox(client, tenantId);
  const desktop = useDesktopPermission();
  const jobs = (reports.data?.runs || []).map((run) => runToOutageJob(run, locale));
  const notifications = notificationRows(t, inbox.data?.notifications, locale);

  const attempt = async (action) => {
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(error);
    }
  };

  const read = (ids) =>
    attempt(async () => {
      if (ids.length) await client.acknowledge(tenantId, ids);
      inbox.reload();
    });

  const download = (_, job) =>
    attempt(async () => {
      const { files } = await client.download(tenantId, job.id);
      for (const file of files) saveBlob(file.fileName, await client.file(file.downloadPath));
    });

  return (
    <>
      <div className="ra-top">
        {heading}
        <NotificationBell
          notifications={notifications}
          subjectOf={(item) => jobs.find((job) => job.id === item.objectRef.id)?.name || item.text}
          onOpen={(item) => {
            read(item.readAt ? [] : [item.id]);
            setHighlight(item.objectRef.id);
          }}
          onReadAll={() => read(notifications.filter((item) => !item.readAt).map((item) => item.id))}
          canAsk={desktop.permission === "default"}
          onAskPermission={desktop.ask}
        />
      </div>
      <ErrorNote error={failure} />
      <ErrorNote error={reports.error} onRetry={reports.reload} />
      {reports.data && <ReportsTable key={highlight} highlight={highlight} jobs={jobs} onAction={download} suggestions={[]} onPick={() => {}} />}
    </>
  );
};

OutageView.propTypes = { client: PropTypes.object.isRequired, tenantId: PropTypes.string.isRequired, heading: PropTypes.node.isRequired };

export default OutageView;
