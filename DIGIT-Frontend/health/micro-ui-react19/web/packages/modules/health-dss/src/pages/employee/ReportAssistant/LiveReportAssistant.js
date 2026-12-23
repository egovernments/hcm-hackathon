import React, { useCallback, useMemo, useState } from "react";
import PropTypes from "prop-types";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { HeaderComponent, Tab } from "@egovernments/digit-ui-components";
import AreaPicker from "../../../components/ReportAssistant/live/AreaPicker";
import ErrorNote from "../../../components/ReportAssistant/live/ErrorNote";
import ReportBuilder from "../../../components/ReportAssistant/live/ReportBuilder";
import RunsTable from "../../../components/ReportAssistant/live/RunsTable";
import TemplateList from "../../../components/ReportAssistant/live/TemplateList";
import Select from "../../../components/ReportAssistant/Select";
import "../../../components/ReportAssistant/reportAssistant.css";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { createReportClient } from "../../../services/reportAssistant/reportService";

/** The signed-in user, read at the time of each call so that a new token is used. */
const session = () => {
  const user = Digit.UserService.getUser();
  return { token: user?.access_token, user: user?.info };
};

/**
 * Report Assistant on the report service: campaigns, areas, templates, preview, creation,
 * history and download. What the service does not offer yet (schedules, chat, notifications)
 * is not shown, so that nothing on this screen is made up except the labelled preview rows.
 */
const LiveReportAssistant = ({ serviceUrl, tenantId }) => {
  const { t, i18n } = useTranslation();
  const { search } = useLocation();
  const client = useMemo(() => createReportClient(serviceUrl, session), [serviceUrl]);
  const [picked, setPicked] = useState(new URLSearchParams(search).get("campaignNumber") || "");
  const [areaCode, setAreaCode] = useState("");
  const [tab, setTab] = useState("reports");
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState("");

  const { data, error, loading, reload } = useLoad(useCallback(() => client.contexts(tenantId), [client, tenantId]));
  const contexts = data?.contexts || [];
  const context = contexts.find((item) => item.contextId === picked) || contexts[0];
  const criteria = useMemo(
    () => context && { tenantId: context.tenantId, contextId: context.contextId, locale: i18n.language },
    [context, i18n.language],
  );

  const open = (name) => {
    setTab(name);
    setCode("");
    setNotice("");
  };

  return (
    <div className="ra">
      <div className="ra-main">
        <HeaderComponent className="ra-heading">{t(RA.TITLE)}</HeaderComponent>
        {loading && <p role="status">{t(RA.CAMPAIGNS_LOADING)}</p>}
        <ErrorNote error={error} onRetry={reload} />
        {data && !context && <p className="ra-note">{t(RA.NO_CAMPAIGNS)}</p>}
        {context && (
          <>
            <section className="ra-panel ra-scope" aria-label={t(RA.CAMPAIGN)}>
              <Select
                label={t(RA.CAMPAIGN)}
                options={contexts.map((item) => ({ value: item.contextId, label: item.campaignName || item.contextId }))}
                value={context.contextId}
                onChange={(value) => {
                  setPicked(value);
                  setAreaCode("");
                  setCode("");
                }}
              />
              <p className="ra-note">
                {context.campaignStartDate} → {context.campaignEndDate}
              </p>
              <AreaPicker key={context.contextId} client={client} criteria={criteria} onChange={setAreaCode} />
            </section>
            {notice && (
              <p className="ra-notice" role="status">
                {notice}
              </p>
            )}
            <Tab
              showNav
              configNavItems={[
                { code: "reports", name: t(RA.TAB_MY_REPORTS) },
                { code: "create", name: t(RA.TAB_CREATE) },
              ]}
              configItemKey="code"
              configDisplayKey="name"
              activeLink={tab}
              setActiveLink={open}
            />
            {tab === "reports" && <RunsTable key={context.contextId} client={client} context={context} onCreate={() => open("create")} />}
            {tab === "create" && !code && <TemplateList key={context.contextId} client={client} context={context} onChoose={setCode} />}
            {tab === "create" && code && (
              <ReportBuilder
                key={`${context.contextId}-${code}`}
                client={client}
                context={context}
                code={code}
                areaCode={areaCode}
                locale={i18n.language || "en_IN"}
                onBack={() => setCode("")}
                onCreated={() => {
                  open("reports");
                  setNotice(t(RA.CREATED_NOTICE));
                }}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
};

LiveReportAssistant.propTypes = { serviceUrl: PropTypes.string.isRequired, tenantId: PropTypes.string.isRequired };

export default LiveReportAssistant;
