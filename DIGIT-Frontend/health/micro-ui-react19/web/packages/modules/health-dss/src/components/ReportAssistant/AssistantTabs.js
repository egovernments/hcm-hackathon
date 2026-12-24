import React, { useEffect } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Tab } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import { measured } from "../../hooks/reportAssistant/measured";
import { LIVE_TABS, TABS, tabForKey } from "../../services/reportAssistant/tabs";

const measureTabs = measured("--ra-tabs");
const measureBar = measured("--ra-bar");
const LABELS = { reports: RA.TAB_MY_REPORTS, create: RA.TAB_CREATE, yours: RA.YOUR_TEMPLATES, team: RA.TEAM_TEMPLATES };

/** Puts the keyboard on a tab, for a button that opens it and is then gone. */
export const focusTab = (code) => document.getElementById(`tab-${code}`)?.focus();

/** DIGIT's tabs with the arrow keys, which DIGIT leaves out: only the open tab can be reached with the Tab key. */
const AssistantTabs = ({ tabs = TABS, active, onOpen }) => {
  const { t } = useTranslation();
  useEffect(() => measureBar(document.querySelector(".digit-topbar")), []);
  const onKeyDown = (event) => {
    const next = tabForKey(event.key, active, tabs);
    if (!next) return;
    event.preventDefault();
    focusTab(next);
    onOpen(next);
  };

  return (
    <div ref={measureTabs} role="presentation" className="ra-tabs" onKeyDown={onKeyDown}>
      <Tab
        showNav
        configNavItems={tabs.map((code) => ({ code, name: t(LABELS[code]) }))}
        configItemKey="code"
        configDisplayKey="name"
        activeLink={active}
        setActiveLink={onOpen}
      />
    </div>
  );
};

AssistantTabs.propTypes = {
  tabs: PropTypes.arrayOf(PropTypes.oneOf(LIVE_TABS)),
  active: PropTypes.oneOf(LIVE_TABS).isRequired,
  onOpen: PropTypes.func.isRequired,
};

export default AssistantTabs;
