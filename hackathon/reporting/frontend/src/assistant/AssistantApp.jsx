import { useCallback, useState } from "react";
import { BreadCrumb, Button, Header, HeaderComponent, Tab } from "../ui";
import { saveFile } from "../utils/download";
import { sampleFile } from "./files";
import logoWhite from "./brand/digit-footer-bw.png";
import logo from "./brand/digit-footer.png";
import Catalogue from "./Catalogue";
import ChatPopup from "./ChatPopup";
import HelloChat from "./HelloChat";
import LoginScreen from "./LoginScreen";
import ReportsTable from "./ReportsTable";
import Select from "./Select";
import useJobs from "./useJobs";
import { DEFAULT_REPORTS, SAMPLE_TEMPLATES, TENANTS, campaignsFor, login, reportById, sampleRows } from "./mockApi";

const TABS = [
  { code: "reports", name: "My reports" },
  { code: "create", name: "Create a report" },
];

/** A file of made-up rows, so the download step can be tried. */
const downloadSample = (report, name, columns, format) => {
  const header = columns.map((key) => report.columns.find((item) => item.key === key).label);
  const table = [header, ...sampleRows(report).map((row) => columns.map((key) => row[key]))];
  const safeName = name.replace(/[^a-z0-9]+/gi, "_").toLowerCase();
  saveFile(sampleFile(format, `${name} (made-up sample)`, table), `sample_${safeName}.${format}`);
};

/** Report Assistant prototype: sign in, pick a tenant and campaign, then use the two tabs. */
const AssistantApp = () => {
  const [user, setUser] = useState(null);
  const [tenant, setTenant] = useState("");
  const [campaignNumber, setCampaignNumber] = useState("");
  const [tab, setTab] = useState("reports");
  const [choice, setChoice] = useState(null);
  const [templates, setTemplates] = useState(SAMPLE_TEMPLATES);
  const [notice, setNotice] = useState("");
  const [hello, setHello] = useState(false);
  const { jobs, add, update, remove } = useJobs();

  const campaigns = campaignsFor(tenant).map((item) => ({ ...item, code: item.number, label: `${item.name} (${item.number})` }));
  const campaign = campaigns.find((item) => item.number === campaignNumber);
  const closeChat = useCallback(() => setChoice(null), []);

  const finish = (message) => {
    setChoice(null);
    setTab("reports");
    setNotice(message);
  };

  const onDownload = ({ report, name, columns, format, rows }) => {
    downloadSample(report, name, columns, format);
    add({ name, campaign: campaign.number, state: "running", when: "Started just now", reportId: report.id, columns, rows });
    finish(`${name}: your sample file is downloading.`);
  };

  const onSchedule = ({ name, when, format }) => {
    add({ name, campaign: campaign.number, state: "scheduled", when, format });
    finish(`${name} is scheduled: ${when}.`);
  };

  const onAction = (action, job, format) => {
    if (action === "Pause") update(job.id, { state: "paused" });
    if (action === "Resume") update(job.id, { state: "scheduled" });
    if (action === "Cancel") remove(job.id);
    if (action === "Run again") update(job.id, { state: "running", when: "Started just now" });
    if (action === "Download") {
      const report = DEFAULT_REPORTS.find((item) => item.id === job.reportId || item.name === job.name) || DEFAULT_REPORTS[1];
      downloadSample(report, job.name, job.columns || report.columns.map((item) => item.key), format);
    }
  };

  return (
    <div className="ra">
      {!user && <LoginScreen onLogin={async (name) => setUser(await login(name))} />}
      {user && (
        <>
          <Header
            className="ra-topbar"
            theme="dark"
            img={logoWhite}
            ulb={TENANTS.find((item) => item.code === tenant)?.name || "HCM"}
            actionFields={[
              <span key="user" className="ra-user">
                {user.name}
              </span>,
              <Button key="out" variation="secondary" size="medium" label="Sign out" onClick={() => setUser(null)} />,
            ]}
          />
          <main className="ra-main">
            <div className="ra-phone-only">
              <Button variation="link" label="Sign out" onClick={() => setUser(null)} />
            </div>
            <BreadCrumb
              crumbs={[
                { internalLink: "/", content: "Home", show: true },
                { internalLink: "/", content: "Report Assistant", show: true },
              ]}
            />
            <HeaderComponent className="ra-heading">Report Assistant</HeaderComponent>
            <p className="ra-note">Prototype with made-up data.</p>
            <section className="ra-panel ra-scope" aria-label="Tenant and campaign">
              <Select
                label="Tenant"
                placeholder="Select a tenant"
                options={TENANTS.map((item) => ({ value: item.code, label: item.name }))}
                value={tenant}
                onChange={(code) => {
                  setTenant(code);
                  setCampaignNumber("");
                }}
              />
              <Select
                label="Campaign"
                placeholder="Select a campaign"
                disabled={!tenant}
                options={campaigns.map((item) => ({ value: item.number, label: item.label }))}
                value={campaignNumber}
                onChange={setCampaignNumber}
              />
              {campaign && (
                <p className="ra-note">
                  {campaign.type} · {campaign.start} to {campaign.end}
                </p>
              )}
            </section>
            {notice && (
              <p className="ra-notice" role="status">
                {notice}
              </p>
            )}
            {!campaign && <p className="ra-note">Choose a tenant and a campaign to see your reports.</p>}
            {campaign && (
              <>
                <Tab
                  showNav
                  configNavItems={TABS}
                  configItemKey="code"
                  configDisplayKey="name"
                  activeLink={tab}
                  setActiveLink={(code) => {
                    setTab(code);
                    setNotice("");
                  }}
                />
                {tab === "reports" && <ReportsTable jobs={jobs.filter((job) => job.campaign === campaign.number)} onAction={onAction} />}
                {tab === "create" && <Catalogue templates={templates} onChoose={setChoice} />}
              </>
            )}
          </main>
          <footer className="ra-footer">
            <img className="ra-footer-logo" src={logo} alt="Powered by DIGIT" />
          </footer>
          {!choice && !hello && (
            <button type="button" className="ra-launcher" onClick={() => setHello(true)}>
              <span aria-hidden="true">💬</span> Hi! Need a report?
            </button>
          )}
          {!choice && hello && (
            <HelloChat
              ready={Boolean(campaign)}
              choices={[
                ...DEFAULT_REPORTS.map((report) => ({ report, name: report.name, answers: {} })),
                ...templates.map((item) => ({ report: reportById(item.base), name: item.name, answers: item.answers, columns: item.columns })),
              ]}
              onPick={(picked) => {
                setHello(false);
                setChoice(picked);
              }}
              onClose={() => setHello(false)}
            />
          )}
          {choice && campaign && (
            <ChatPopup
              key={choice.name}
              choice={choice}
              campaign={campaign}
              onClose={closeChat}
              onDownload={onDownload}
              onSchedule={onSchedule}
              onSaveTemplate={(template) => setTemplates((all) => [...all, { id: `t${all.length + 1}`, ...template }])}
            />
          )}
        </>
      )}
    </div>
  );
};

export default AssistantApp;
