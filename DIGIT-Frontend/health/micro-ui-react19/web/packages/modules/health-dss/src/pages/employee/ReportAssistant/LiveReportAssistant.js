import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { HeaderComponent } from "@egovernments/digit-ui-components";
import AssistantTabs, { focusTab } from "../../../components/ReportAssistant/AssistantTabs";
import ChatLauncher from "../../../components/ReportAssistant/ChatLauncher";
import ErrorNote from "../../../components/ReportAssistant/live/ErrorNote";
import Greeting from "../../../components/ReportAssistant/live/Greeting";
import InsightsPanel from "../../../components/ReportAssistant/live/InsightsPanel";
import LiveChat from "../../../components/ReportAssistant/live/LiveChat";
import LivePopup from "../../../components/ReportAssistant/live/LivePopup";
import { newKey } from "../../../components/ReportAssistant/live/ReportPane";
import RerunForm from "../../../components/ReportAssistant/live/RerunForm";
import ShareForm from "../../../components/ReportAssistant/live/ShareForm";
import TemplateList from "../../../components/ReportAssistant/live/TemplateList";
import NotificationBell from "../../../components/ReportAssistant/NotificationBell";
import ReportsTable from "../../../components/ReportAssistant/ReportsTable";
import Select from "../../../components/ReportAssistant/Select";
import "../../../components/ReportAssistant/reportAssistant.css";
import { RA } from "../../../configs/reportAssistant/keys";
import useChat from "../../../hooks/reportAssistant/useChat";
import useDesktopPermission from "../../../hooks/reportAssistant/useDesktopPermission";
import useInbox, { useContexts } from "../../../hooks/reportAssistant/useInbox";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import usePolled from "../../../hooks/reportAssistant/usePolled";
import { askedCampaign, campaignLink, findReport, pickContext, withOpened, withPicked } from "../../../services/reportAssistant/campaign";
import { chooseFollowUp } from "../../../services/reportAssistant/greeting";
import { saveBlob } from "../../../services/reportAssistant/files";
import { shareWith } from "../../../services/reportAssistant/people";
import { runToJob, scheduleToJob, toSchedule } from "../../../services/reportAssistant/liveData";
import { NO_RUNS, readRows, refreshRuns } from "../../../services/reportAssistant/pages";
import { createReportClient, session } from "../../../services/reportAssistant/reportService";
import { ACTIVE_STATUSES, labelOf, templateName } from "../../../services/reportAssistant/reportSpec";
import { LIVE_TABS } from "../../../services/reportAssistant/tabs";

const RUN_POLL_MS = 3000;
const COVERAGE = "COVERAGE_BY_BOUNDARY";
const runDelay = ({ runs }) => (runs.some((run) => ACTIVE_STATUSES.includes(run.status)) ? RUN_POLL_MS : 0);

/** One campaign: the user's reports, the templates, the chat button and the report window. */
const Campaign = ({ client: service, context, contexts, heading, onCampaign, opened, onOpenReport }) => {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || "en_IN";
  const [tab, setTab] = useState("reports");
  const [choice, setChoice] = useState(null);
  const [sharing, setSharing] = useState(null);
  const [rerunning, setRerunning] = useState(null);
  const [notice, setNotice] = useState("");
  const [highlight, setHighlight] = useState(opened?.id || "");
  const [failure, setFailure] = useState(null);
  // The report just asked for is saved to the computer as soon as it is ready.
  const awaited = useRef("");
  const [dismissed, setDismissed] = useState([]);
  // The reports a schedule was offered for: each is asked about once.
  const offered = useRef([]);
  const { tenantId, contextId } = context;

  const templates = useLoad(useCallback(() => service.templates(tenantId, contextId), [service, tenantId, contextId]));
  const { reload: reloadTemplates } = templates;
  const client = useMemo(
    () => ({
      ...service,
      saveTemplate: async (...args) => {
        const saved = await service.saveTemplate(...args);
        reloadTemplates();
        return saved;
      },
    }),
    [service, reloadTemplates],
  );
  const kept = useRef(NO_RUNS);
  const wanted = useRef(0);
  const reports = usePolled(
    useCallback(async () => {
      const askRuns = async (...args) => {
        const { runs, totalCount } = await client.runs(tenantId, contextId, ...args);
        return { rows: runs, totalCount };
      };
      const askSchedules = async (offset) => {
        const { schedules, totalCount } = await client.schedules(tenantId, contextId, offset);
        return { rows: schedules, totalCount };
      };
      const [found, planned] = await Promise.all([refreshRuns(askRuns, kept.current, wanted.current), readRows(askSchedules, 0, Infinity)]);
      kept.current = found;
      return { ...found, schedules: planned.rows };
    }, [client, tenantId, contextId]),
    runDelay,
  );
  const { reload: reloadReports } = reports;
  const loadMore = useCallback(
    (count) => {
      wanted.current = Math.max(wanted.current, count);
      reloadReports();
    },
    [reloadReports],
  );
  const inbox = useInbox(client, tenantId);
  const desktop = useDesktopPermission();

  const chat = useChat(client, context, locale);

  const names = useMemo(
    () => Object.fromEntries((templates.data?.templates || []).map((item) => [item.code, templateName(t, item)])),
    [templates.data, t],
  );
  const jobs = [
    ...(reports.data?.schedules || []).map((item) => scheduleToJob(item, names, locale, t)),
    ...withOpened(reports.data?.runs || [], opened).map((item) => runToJob(item, names, locale, context.features.includes("SHARE"))),
  ];
  // Another user's report, opened from a notification, is on top of the user's own.
  const total = (reports.data?.total || 0) + (opened && opened.owner !== session().user.uuid ? 1 : 0);
  const running = jobs.filter((job) => job.state === "running").length;
  const scheduled = reports.data?.schedules.length || 0;
  const counts = { all: total + scheduled, scheduled, running, history: total - running };
  const notifications = (inbox.data?.notifications || []).map((item) => ({
    ...item,
    titleCode: labelOf(t, item.titleCode),
    createdAt: new Date(item.createdAt).toLocaleString(locale.replace("_", "-")),
  }));

  const attempt = async (action) => {
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(error);
    }
  };

  const download = useCallback(
    async (runId) => {
      const { files } = await client.download(tenantId, runId);
      for (const file of files) saveBlob(file.fileName, await client.file(file.downloadPath));
    },
    [client, tenantId],
  );

  const runs = reports.data?.runs;
  const { reload: reloadInbox } = inbox;
  useEffect(() => {
    const run = runs?.find((item) => item.id === awaited.current);
    if (!run || ACTIVE_STATUSES.includes(run.status)) return;
    awaited.current = "";
    reloadInbox();
    if (run.status === "COMPLETED") download(run.id).catch(setFailure);
  }, [runs, download, reloadInbox]);

  useEffect(() => {
    if (!opened) return;
    setTab("reports");
    setNotice("");
    setHighlight(opened.id);
  }, [opened]);

  /** Shows the new report on the page, behind any open window. */
  const made = (message, id) => {
    setFailure(null);
    setTab("reports");
    setNotice(message);
    setHighlight(id);
    reports.reload();
  };

  const closeAll = () => {
    setChoice(null);
    setRerunning(null);
  };

  const share = async (run, codes) => {
    const result = await shareWith(client, tenantId, run.id, codes);
    if (!result.failed.length && !result.unknown.length) {
      setSharing(null);
      setFailure(null);
      setNotice(t(RA.SHARED_NOTICE));
    }
    reloadInbox();
    return result;
  };

  const alert = (spec, measure, value) =>
    client.alert({ spec, measure, op: "LT", value, recipients: [session().user.uuid], channels: ["IN_APP"] }, newKey());

  const create = async (spec, acknowledgeLarge) => {
    const { run } = await client.create(spec, newKey(), acknowledgeLarge);
    awaited.current = run.id;
    inbox.expect(run.id);
    made(t(RA.CREATED_NOTICE), run.id);
    return run;
  };

  /** Creates from the chat, which stays open, and gives the question to ask next, if any. */
  const createInChat = async (...args) => {
    const run = await create(...args);
    if (offered.current.includes(run.templateCode)) return null;
    offered.current.push(run.templateCode);
    return chooseFollowUp(run, { schedules: reports.data?.schedules || [], names, canSchedule: context.features.includes("SCHEDULE") }, t);
  };

  const save = (name, spec) => client.saveTemplate(name, spec, newKey());

  const schedule = async (spec, form) => {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const answer = await client.schedule(toSchedule(form, spec, session().user.uuid, timezone, context.campaignEndDate), newKey());
    made(t(RA.SCHEDULED_NOTICE), answer.schedule.id);
  };

  const thenClose =
    (action) =>
    async (...args) => {
      await action(...args);
      closeAll();
    };

  const onAction = (action, job) =>
    attempt(async () => {
      if (action === "download") await download(job.id);
      if (action === "cancel") await (job.schedule ? client.cancelSchedule(tenantId, job.id) : client.cancel(tenantId, job.id));
      if (action === "share") setSharing(job);
      else if (action === "rerun") setRerunning(job);
      else reports.reload();
    });

  const read = (ids) =>
    attempt(async () => {
      if (ids.length) await client.acknowledge(tenantId, ids);
      reloadInbox();
    });

  const choose = (code) => setChoice({ code, name: names[code] || code, answers: {} });
  const chatChoices = (templates.data?.templates || []).map((item) => ({
    code: item.code,
    name: names[item.code],
    answers: {},
    report: { id: item.code, prompts: [], columns: [] },
  }));

  const open = (name) => {
    setTab(name);
    setNotice("");
  };
  const openCreate = () => {
    focusTab("create");
    open("create");
  };

  return (
    <>
      <section className="ra-top" aria-label={t(RA.CAMPAIGN)}>
        {heading}
        <Select
          label={t(RA.CAMPAIGN)}
          options={contexts.map((item) => ({ value: item.contextId, label: item.campaignName || item.contextId }))}
          value={contextId}
          onChange={onCampaign}
        />
        <p className="ra-note">
          {context.campaignStartDate} → {context.campaignEndDate}
        </p>
        <NotificationBell
          notifications={notifications}
          subjectOf={(item) => jobs.find((job) => job.id === item.objectRef.id)?.name || item.text}
          onOpen={(item) => {
            read(item.readAt ? [] : [item.id]);
            open("reports");
            if (item.objectRef.type === "REPORT_RUN") onOpenReport(item.objectRef.id);
            else setHighlight(item.objectRef.id);
          }}
          onReadAll={() => read(notifications.filter((item) => !item.readAt).map((item) => item.id))}
          canAsk={desktop.permission === "default"}
          onAskPermission={desktop.ask}
        />
      </section>
      {notice && (
        <p className="ra-notice" role="status">
          {notice}
        </p>
      )}
      <ErrorNote error={failure} />
      <InsightsPanel
        client={client}
        context={context}
        locale={locale}
        names={names}
        onReport={(area) => setChoice({ code: COVERAGE, name: names[COVERAGE] || COVERAGE, answers: { area } })}
        onOpen={choose}
        onDismissed={(id) => setDismissed((all) => [...all, id])}
      />
      <AssistantTabs tabs={LIVE_TABS} active={tab} onOpen={open} />
      {tab === "reports" && (
        <>
          <ErrorNote error={reports.error} onRetry={reports.reload} />
          {sharing && (
            <ShareForm
              // The table beside it has a report's id as its key too.
              key={`share-${sharing.id}`}
              name={sharing.name}
              onShare={(codes) => share(sharing, codes)}
              onClose={() => setSharing(null)}
            />
          )}
          <ReportsTable
            // A new report remounts the table, which clears any filter that would hide it.
            key={highlight}
            highlight={highlight}
            jobs={jobs}
            counts={counts}
            onMore={reports.data?.read < reports.data?.total && !reports.error ? loadMore : undefined}
            onAction={onAction}
            onCreate={openCreate}
            suggestions={chatChoices.slice(0, 3)}
            onPick={(item) => choose(item.code)}
          />
        </>
      )}
      {tab !== "reports" && (
        <TemplateList tab={tab} templates={templates} canShare={context.features.includes("SHARE")} onChoose={choose} onCreate={openCreate} />
      )}
      <ChatLauncher
        choices={chatChoices}
        ready={chatChoices.length > 0}
        hidden={Boolean(choice)}
        onPick={setChoice}
        renderGreeting={
          reports.data && inbox.data && templates.data
            ? (saying) => (
                <Greeting
                  {...saying}
                  client={client}
                  context={context}
                  locale={locale}
                  notifications={inbox.data.notifications}
                  runs={reports.data.runs}
                  schedules={reports.data.schedules}
                  names={names}
                  onRun={(id, notificationId) => {
                    read([notificationId]);
                    open("reports");
                    setHighlight(id);
                  }}
                  onTemplate={choose}
                />
              )
            : undefined
        }
        renderChat={
          context.features.includes("CHAT")
            ? ({ onClose, onPick, greeting, greetedInsight }) => (
                <LiveChat
                  greeting={greeting}
                  hiddenInsights={[...dismissed, greetedInsight]}
                  client={client}
                  chat={chat}
                  choices={chatChoices}
                  context={context}
                  locale={locale}
                  userId={session().user.uuid}
                  onClose={onClose}
                  onPick={onPick}
                  onGenerate={createInChat}
                  onSchedule={schedule}
                  onAlert={alert}
                  onSave={save}
                  onOpenReport={download}
                />
              )
            : undefined
        }
      />
      {rerunning && (
        <RerunForm
          client={client}
          context={context}
          spec={rerunning.run.spec}
          earlier
          title={t(RA.ACTION_RUN_AGAIN)}
          name={rerunning.name}
          locale={locale}
          onClose={() => setRerunning(null)}
          onCreate={thenClose(create)}
          onSchedule={thenClose(schedule)}
        />
      )}
      {choice && (
        <LivePopup
          key={choice.code}
          client={client}
          chat={chat}
          context={context}
          choice={choice}
          choices={chatChoices}
          locale={locale}
          userId={session().user.uuid}
          onClose={() => setChoice(null)}
          onCreate={thenClose(create)}
          onSchedule={thenClose(schedule)}
          onAlert={alert}
          hiddenInsights={dismissed}
          inChat={{ onGenerate: createInChat, onSchedule: schedule }}
          onSave={save}
          onOpenReport={download}
        />
      )}
    </>
  );
};

/** Report Assistant on the report service: the sample assistant's screen with real data. */
const LiveReportAssistant = ({ serviceUrl, tenantId }) => {
  const { t } = useTranslation();
  const { search, state } = useLocation();
  const client = useMemo(() => createReportClient(serviceUrl, session), [serviceUrl]);
  const navigate = useNavigate();
  const asked = askedCampaign(search);
  const [opened, setOpened] = useState(null);
  const [failure, setFailure] = useState(null);
  const followed = useRef(null);
  const onPage = useRef(true);
  const { data, error, loading, reload } = useContexts(client, tenantId);
  const contexts = data?.contexts || [];
  const context = pickContext(contexts, asked);
  // Without a state, so that a reload does not open an earlier notification's report again.
  const pick = (contextId) => navigate({ search: withPicked(search, contextId) }, { replace: true, state: null });
  useEffect(() => {
    onPage.current = true;
    return () => {
      onPage.current = false;
    };
  }, []);

  /** Shows the report of a notification, in its own campaign. */
  const openReport = async (id) => {
    setFailure(null);
    try {
      const run = await findReport(client, tenantId, contexts, id);
      // The answer must not bring back a user who has left the page.
      if (!onPage.current) return;
      pick(run.contextId);
      setOpened(run);
    } catch (error) {
      setFailure(error);
    }
  };
  useEffect(() => {
    // Followed once, so that a refreshed campaign list does not pull the user back.
    if (!data || !state?.reportId || followed.current === state) return;
    followed.current = state;
    openReport(state.reportId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, data]);

  // Reports made before the assistant stay on their own page, for the campaign on screen or the one asked for.
  const older = context ? [context.campaignNumber, context.campaignName] : [asked.number, asked.name];

  const heading = (
    <>
      <HeaderComponent className="ra-heading">{t(RA.TITLE)}</HeaderComponent>
      {older[0] && (
        <Link className="ra-link" to={campaignLink("campaign-reports", ...older)}>
          {t(RA.OLDER_REPORTS)}
        </Link>
      )}
    </>
  );

  return (
    <div className="ra">
      <div className="ra-main">
        {!context && <div className="ra-top">{heading}</div>}
        {loading && <p role="status">{t(RA.CAMPAIGNS_LOADING)}</p>}
        <ErrorNote error={error} onRetry={reload} />
        <ErrorNote error={failure} />
        {data && !contexts.length && <p className="ra-note">{t(RA.NO_CAMPAIGNS)}</p>}
        {contexts.length > 0 && !context && (
          <section className="ra-panel" aria-label={t(RA.CAMPAIGN)}>
            <p role="alert">{t(RA.CAMPAIGN_NOT_FOUND)}</p>
            <Select
              label={t(RA.SELECT_CAMPAIGN)}
              options={contexts.map((item) => ({ value: item.contextId, label: item.campaignName || item.contextId }))}
              value=""
              onChange={pick}
            />
          </section>
        )}
        {context && (
          <Campaign
            key={context.contextId}
            client={client}
            context={context}
            contexts={contexts}
            heading={heading}
            onCampaign={pick}
            opened={opened?.contextId === context.contextId ? opened : null}
            onOpenReport={openReport}
          />
        )}
      </div>
    </div>
  );
};

Campaign.propTypes = {
  client: PropTypes.object.isRequired,
  context: PropTypes.object.isRequired,
  contexts: PropTypes.array.isRequired,
  heading: PropTypes.node.isRequired,
  onCampaign: PropTypes.func.isRequired,
  opened: PropTypes.object,
  onOpenReport: PropTypes.func.isRequired,
};
LiveReportAssistant.propTypes = { serviceUrl: PropTypes.string.isRequired, tenantId: PropTypes.string.isRequired };

export default LiveReportAssistant;
