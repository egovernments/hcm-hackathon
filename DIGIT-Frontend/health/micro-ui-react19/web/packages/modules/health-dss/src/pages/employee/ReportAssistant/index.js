import React, { useCallback, useState } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { HeaderComponent, Tab } from "@egovernments/digit-ui-components";
import AssistantPopup from "../../../components/ReportAssistant/AssistantPopup";
import Catalogue from "../../../components/ReportAssistant/Catalogue";
import ChatLauncher from "../../../components/ReportAssistant/ChatLauncher";
import NotificationBell from "../../../components/ReportAssistant/NotificationBell";
import ReportsTable from "../../../components/ReportAssistant/ReportsTable";
import Select from "../../../components/ReportAssistant/Select";
import { nameOf } from "../../../components/ReportAssistant/format";
import "../../../components/ReportAssistant/reportAssistant.css";
import { RA } from "../../../configs/reportAssistant/keys";
import { reportServiceUrl } from "../../../services/reportAssistant/reportService";
import LiveReportAssistant from "./LiveReportAssistant";
import useNotifications from "../../../hooks/reportAssistant/useNotifications";
import useReportJobs from "../../../hooks/reportAssistant/useReportJobs";
import { saveReport } from "../../../services/reportAssistant/files";
import { reportTenant } from "../../../services/reportAssistant/tenant";
import { DEFAULT_REPORTS, SAMPLE_CAMPAIGNS, SAMPLE_TEMPLATES, reportById, sampleRows } from "../../../services/reportAssistant/mockData";

/** The sample campaigns, plus the one the user came from on the campaign reports page. */
const campaignList = (number, name) => {
  if (!number || SAMPLE_CAMPAIGNS.some((campaign) => campaign.number === number)) return SAMPLE_CAMPAIGNS;
  return [{ number, name: name || number }, ...SAMPLE_CAMPAIGNS];
};

/**
 * Report Assistant: the user's reports on one tab, new reports on the other, and a chat that
 * builds a report. All of its data is made up; it is shown when no report service is configured
 * (see LiveReportAssistant).
 */
const SampleReportAssistant = () => {
  const { t } = useTranslation();
  const { search } = useLocation();
  const query = new URLSearchParams(search);
  // The campaign the user came from, else the first one in the list.
  const [campaignNumber, setCampaignNumber] = useState(query.get("campaignNumber") || SAMPLE_CAMPAIGNS[0].number);
  // Each report asked for records this tenant, as the report service expects.
  const tenantId = reportTenant(window.globalConfigs, Digit.ULBService.getCurrentTenantId());
  const [tab, setTab] = useState("reports");
  const [choice, setChoice] = useState(null);
  const [templates, setTemplates] = useState(SAMPLE_TEMPLATES);
  const [notice, setNotice] = useState("");
  // The report just asked for, so that it can be pointed out in the table.
  const [highlight, setHighlight] = useState("");
  const { jobs, add, update, remove } = useReportJobs();
  const { notifications, read, askPermission, canAsk } = useNotifications(jobs, t);

  const campaigns = campaignList(query.get("campaignNumber"), query.get("campaignName"));
  const campaign = campaigns.find((item) => item.number === campaignNumber);
  const closeChat = useCallback(() => setChoice(null), []);

  /** A file of made-up rows, so the download step can be tried. */
  const download = (report, name, columns, format) => {
    const header = columns.map((key) => t(report.columns.find((column) => column.key === key).label));
    const table = [header, ...sampleRows(report).map((row) => columns.map((key) => row[key]))];
    saveReport(format, name, table);
  };

  const finish = (message, id) => {
    setHighlight(id);
    setChoice(null);
    setTab("reports");
    setNotice(message);
  };

  const onDownload = ({ report, name, columns, format, rows }) => {
    download(report, name, columns, format);
    const id = add({
      tenantId,
      name,
      campaign: campaignNumber,
      state: "running",
      whenKey: RA.STARTED_NOW,
      reportId: report.id,
      columns,
      format,
      rows,
    });
    finish(`${t(RA.DOWNLOADING_NOTICE)} ${name}`, id);
  };

  const onSchedule = ({ name, when, reportId, columns, format, rows }) => {
    const id = add({ tenantId, name, campaign: campaignNumber, state: "scheduled", when, reportId, columns, format, rows });
    finish(`${t(RA.SCHEDULED_NOTICE)} ${name} · ${when}`, id);
  };

  const onAction = (action, job, format) => {
    if (action === "pause") update(job.id, { state: "paused" });
    if (action === "resume") update(job.id, { state: "scheduled" });
    if (action === "cancel") remove(job.id);
    if (action === "rerun") update(job.id, { state: "running", when: undefined, whenKey: RA.STARTED_NOW });
    if (action === "download") {
      const report = reportById(job.reportId);
      download(report, nameOf(job, t), job.columns || report.columns.map((column) => column.key), format);
    }
  };

  const jobOf = (notification) => jobs.find((job) => job.id === notification.objectRef.id);

  /** Show the report a notification is about. */
  const openNotification = (notification) => {
    read([notification.id]);
    const job = jobOf(notification);
    if (!job) return;
    if (job.campaign) setCampaignNumber(job.campaign);
    setTab("reports");
    setHighlight(job.id);
  };

  const chatChoices = [
    ...DEFAULT_REPORTS.map((report) => ({ report, name: t(report.name), answers: {} })),
    ...templates.map((item) => ({ report: reportById(item.base), name: nameOf(item, t), answers: item.answers, columns: item.columns })),
  ];

  return (
    <div className="ra">
      <div className="ra-main">
        <HeaderComponent className="ra-heading">{t(RA.TITLE)}</HeaderComponent>
        <p className="ra-note">{t(RA.PROTOTYPE_NOTE)}</p>
        <section className="ra-panel ra-scope" aria-label={t(RA.CAMPAIGN)}>
          <Select
            label={t(RA.CAMPAIGN)}
            placeholder={t(RA.SELECT_CAMPAIGN)}
            options={campaigns.map((item) => ({ value: item.number, label: `${item.name} (${item.number})` }))}
            value={campaignNumber}
            onChange={setCampaignNumber}
          />
          {campaign?.start && (
            <p className="ra-note">
              {campaign.start} → {campaign.end}
            </p>
          )}
          <NotificationBell
            notifications={notifications}
            subjectOf={(notification) => {
              const job = jobOf(notification);
              return job && nameOf(job, t);
            }}
            onOpen={openNotification}
            onReadAll={() => read(notifications.map((item) => item.id))}
            canAsk={canAsk}
            onAskPermission={askPermission}
          />
        </section>
        {notice && (
          <p className="ra-notice" role="status">
            {notice}
          </p>
        )}
        {!campaign && (
          <p className="ra-note" role="status">
            {t(RA.CHOOSE_CAMPAIGN_FIRST)}
          </p>
        )}
        {campaign && (
          <>
            <Tab
              showNav
              configNavItems={[
                { code: "reports", name: t(RA.TAB_MY_REPORTS) },
                { code: "create", name: t(RA.TAB_CREATE) },
              ]}
              configItemKey="code"
              configDisplayKey="name"
              activeLink={tab}
              setActiveLink={(code) => {
                setTab(code);
                setNotice("");
              }}
            />
            {tab === "reports" && (
              <ReportsTable
                // A new report remounts the table, which clears any filter that would hide it.
                key={highlight}
                highlight={highlight}
                jobs={jobs.filter((job) => !job.campaign || job.campaign === campaignNumber)}
                onAction={onAction}
                onCreate={() => {
                  setTab("create");
                  setNotice("");
                }}
                suggestions={chatChoices.slice(0, 3)}
                onPick={setChoice}
              />
            )}
            {tab === "create" && <Catalogue templates={templates} onChoose={setChoice} />}
          </>
        )}
      </div>
      <ChatLauncher choices={chatChoices} ready={Boolean(campaign)} hidden={Boolean(choice)} onPick={setChoice} />
      {choice && campaign && (
        <AssistantPopup
          key={choice.name}
          choice={choice}
          campaign={campaign}
          onClose={closeChat}
          onDownload={onDownload}
          onSchedule={onSchedule}
          onSaveTemplate={(template) => setTemplates((all) => [...all, { id: `t${all.length + 1}`, ...template }])}
        />
      )}
    </div>
  );
};

/** The screen on the report service when the deployment names one, else on sample data. */
const ReportAssistant = () => {
  const serviceUrl = reportServiceUrl(window.globalConfigs);
  if (!serviceUrl) return <SampleReportAssistant />;
  // Each call records this tenant, as the report service expects.
  return <LiveReportAssistant serviceUrl={serviceUrl} tenantId={reportTenant(window.globalConfigs, Digit.ULBService.getCurrentTenantId())} />;
};

export default ReportAssistant;
