import { EmployeeModuleCard } from "@egovernments/digit-ui-react-components";
import React from "react";
import { useTranslation } from "react-i18next";
import { I18N_KEYS } from "../utils/i18nKeyConstants";

const DSSCard = () => {
  const { t } = useTranslation();
  const userInfo = Digit.UserService.getUser();
  const userRoles = userInfo?.info?.roles?.map((roleData) => roleData?.code);

  const ROLES = {
    HEALTH_DSS: ["NATIONAL_SUPERVISOR", "DASHBOARD_VIEWER"],
    // Supervisor Next Best Action (Six PM Sharp): the people who close the day and plan the next one
    NEXT_BEST_ACTION: ["NATIONAL_SUPERVISOR", "PROVINCIAL_SUPERVISOR", "DISTRICT_SUPERVISOR", "HEALTH_FACILITY_SUPERVISOR", "FIELD_SUPERVISOR", "CAMPAIGN_SUPERVISOR"],
  };

  const generateLink = (labelKey, pathSuffix) => {
    return {
      label: t(labelKey),
      link: `/${window?.contextPath}/employee/dss/${pathSuffix}`,
    };
  };
  
  let links = [
    generateLink(I18N_KEYS.COMPONENTS.ACTION_TEST_MY_CAMPAIGNS,"my-campaigns"),
  ];
 
  const seesDashboards = userRoles?.some((role) => ROLES.HEALTH_DSS.includes(role));
  const seesNextBestAction = userRoles?.some((role) => ROLES.NEXT_BEST_ACTION.includes(role));
  if (!seesDashboards && !seesNextBestAction) {
    return null;
  }
  if (!seesDashboards) links = [];
  if (seesNextBestAction) {
    const key = "HCM_SUPERVISOR_NEXT_BEST_ACTION";
    links.push({ label: t(key) === key ? "Supervisor Next Best Action" : t(key), link: `/${window?.contextPath}/employee/dss/next-best-action` });
  }

  const propsForModuleCard = {
    Icon: "Dashboard",
    moduleName: t(I18N_KEYS.COMPONENTS.DASHBOARD),
    kpis: [],
    links: links,
    className: "microplan-employee-module-card",
  };

  return <EmployeeModuleCard {...propsForModuleCard} />;
};

export default DSSCard;