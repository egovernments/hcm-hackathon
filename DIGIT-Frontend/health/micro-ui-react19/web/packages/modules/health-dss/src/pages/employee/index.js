import React, { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Routes, Route, useLocation } from "react-router-dom";
import { BreadCrumb } from "@egovernments/digit-ui-components";
import { I18N_KEYS } from "../../utils/i18nKeyConstants";
import L1Main from "./L1Main";
import L2Main from "./L2Main";
import ViewDashboard from "./ViewDashboard";
import Inbox from "./Inbox";
import ReportsListPage from "./ReportsListPage";
import ReportDetailPage from "./ReportDetailPage";
import ReportAssistant from "./ReportAssistant";
import { RA } from "../../configs/reportAssistant/keys";
import { registerTranslations } from "../../configs/reportAssistant/translations";
import { reportServiceUrl } from "../../services/reportAssistant/reportService";
import ReportAlerts from "../../components/ReportAssistant/ReportAlerts";
import UserActivity from "../../components/UserActivityTracking/UserActivity";

const ProjectBreadCrumb = ({ location }) => {
  const { t } = useTranslation();
  const dashboardId = Digit.SessionStorage.get("dashboardData")?.[0]?.id || "";
  const selectedDashboard = Digit.SessionStorage.get("selectedDashboard");
  const campaignNumber = Digit.SessionStorage.get("campaignSelected")?.campaignNumber;
  const boundaryType = Digit.SessionStorage.get("projectSelected")?.project?.address?.boundaryType?.toLowerCase();
  const boundaryValue =
    Digit.SessionStorage.get("projectSelected")?.boundaryCodeResponse?.message ||
    t(Digit.SessionStorage.get("projectSelected")?.project?.address?.boundary);
  const crumbs = [
    {
      internalLink: `/${window?.contextPath}/employee`,
      content: t(I18N_KEYS.NAVIGATION.HOME),
      show: true,
    },
    {
      internalLink: `/${window?.contextPath}/employee/dss/past-campaigns`,
      content: t(I18N_KEYS.NAVIGATION.HCM_BREADCRUMBS_PAST_CAMPAIGNS),
      show: Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").pop()) === "PAST_CAMPAIGNS",
    },
    {
      internalLink: `/${window?.contextPath}/employee/dss/live-campaigns`,
      content: t(I18N_KEYS.NAVIGATION.HCM_BREADCRUMBS_LIVE_CAMPAIGNS),
      show: Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").pop()) === "LIVE_CAMPAIGNS",
    },
    {
      internalLink: `/${window?.contextPath}/employee/dss/my-campaigns`,
      content: t(I18N_KEYS.COMPONENTS.ACTION_TEST_MY_CAMPAIGNS),
      show:
        Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").pop()) === "MY_CAMPAIGNS" ||
        Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").slice(-2, -1)[0]) === "LEVEL_ONE" ||
        Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").slice(-2, -1)[0]) === "LEVEL_TWO" ||
        Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").pop()) === "CAMPAIGN_REPORTS" ||
        Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").pop()) === "REPORT_DETAIL" ||
        Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").pop()) === "REPORT_ASSISTANT",
    },
    {
      internalLink: `/${window?.contextPath}/employee/dss/view-dashboard`,
      content: t(I18N_KEYS.NAVIGATION.VIEW_DASHBOARD),
      show: Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").pop()) === "VIEW_DASHBOARD",
    },
    {
      internalLink: `/${window?.contextPath}/employee/dss/l1-dashboard`,
      content: t(I18N_KEYS.NAVIGATION.L1_DASHBOARD),
      show: Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").pop()) === "L1_DASHBOARD",
    },
    {
      internalLink: `/${window?.contextPath}/employee/dss/level-one/${dashboardId}`,
      content: t(I18N_KEYS.NAVIGATION.LEVEL_ONE_DASHBOARD),
      query: `campaignNumber=${campaignNumber}&boundaryType=${boundaryType}&boundaryValue=${boundaryValue}`,
      show:
        Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").slice(-2, -1)[0]) === "LEVEL_ONE" ||
        (Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").slice(-2, -1)[0]) === "LEVEL_TWO" &&
          selectedDashboard?.level === "level-one"),
    },
    {
      internalLink: `/${window?.contextPath}/employee/dss/level-two`,
      content: t(I18N_KEYS.NAVIGATION.LEVEL_TWO_DASHBOARD),
      show: Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").slice(-2, -1)[0]) === "LEVEL_TWO",
    },
    {
      internalLink: `/${window?.contextPath}/employee/dss/user-activity-tracking`,
      content: t(I18N_KEYS.USER_ACTIVITY.USER_ACTIVITY_TRACKING),
      show: Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").pop()) === "USER_ACTIVITY_TRACKING",
    },
    {
      internalLink:
        Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").pop()) === "CAMPAIGN_REPORTS"
          ? ""
          : `/${window?.contextPath}/employee/dss/campaign-reports`,
      content: t(I18N_KEYS.NAVIGATION.HCM_CAMPAIGN_REPORTS),
      query: `campaignNumber=${Digit.SessionStorage.get("campaignSelected")?.campaignNumber}&campaignName=${Digit.SessionStorage.get("campaignSelected")?.campaignName}`,
      show:
        Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").pop()) === "CAMPAIGN_REPORTS" ||
        Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").pop()) === "REPORT_DETAIL" ||
        (Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").pop()) === "REPORT_ASSISTANT" &&
          !reportServiceUrl(window.globalConfigs)),
    },
    {
      internalLink: "",
      content: t(I18N_KEYS.NAVIGATION.HCM_REPORT_DETAIL),
      show: Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").pop()) === "REPORT_DETAIL",
    },
    {
      internalLink: "",
      content: t(RA.TITLE),
      show: Digit.Utils.locale.getTransformedLocale(location.pathname.split("/").pop()) === "REPORT_ASSISTANT",
    },
  ];
  return <BreadCrumb crumbs={crumbs} />;
};

const App = ({ stateCode, userType, tenants }) => {
  const location = useLocation();
  const { i18n } = useTranslation();

  // Before the screens render, so that the breadcrumb and the entry button have their wording.
  useMemo(() => registerTranslations(i18n), [i18n, i18n.language]);

  useEffect(() => {
    Digit.SessionStorage.del("HCM_SELECTED_TAB_INDEX");
  }, []);

  return (
    <div className="ground-container">
      <ReportAlerts />
      <ProjectBreadCrumb location={location} />
      <Routes>
        <Route path="my-campaigns" element={<Inbox />} />
        <Route path="view-dashboard" element={<ViewDashboard stateCode={stateCode} />} />
        <Route path="level-one/:moduleCode" element={<L1Main />} />
        <Route path="level-two/:moduleCode" element={<L2Main />} />
        <Route path="user-activity-tracking" element={<UserActivity />} />
        <Route path="campaign-reports" element={<ReportsListPage />} />
        <Route path="report-detail" element={<ReportDetailPage />} />
        <Route path="report-assistant" element={<ReportAssistant />} />
      </Routes>
    </div>
  );
};

export default App;
