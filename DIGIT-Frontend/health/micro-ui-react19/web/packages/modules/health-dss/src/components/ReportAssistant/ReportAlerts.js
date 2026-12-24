import React, { useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../configs/reportAssistant/keys";
import useInbox, { useContexts } from "../../hooks/reportAssistant/useInbox";
import { announcement, freshNotifications, raiseDesktop } from "../../services/reportAssistant/notifications";
import { createReportClient, reportServiceUrl, session } from "../../services/reportAssistant/reportService";
import { reportTenant } from "../../services/reportAssistant/tenant";
import DesktopAsk from "./DesktopAsk";
import "./reportAssistant.css";

/** New notifications, shown on the page until closed and as a desktop message where that is allowed. */
const Alerts = ({ client, tenantId, pollSeconds }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data, reload } = useInbox(client, tenantId, pollSeconds);
  const [pending, setPending] = useState([]);
  const onDesktop = useRef([]);
  const list = data?.notifications;
  const seenKey = `HCM_RA_SEEN_${tenantId}_${session().user?.uuid}`;

  const open = (items) => {
    const path = `/${window.contextPath}/employee/dss/report-assistant`;
    const [item] = items;
    const single = items.length === 1;
    setPending([]);
    navigate(`${path}${window.location.pathname === path ? window.location.search : ""}`, {
      state: single && item.objectRef.type === "REPORT_RUN" ? { reportId: item.objectRef.id } : null,
    });
    // One that could not be marked as read stays unread in the list, which is harmless.
    if (single) client.acknowledge(tenantId, [item.id]).then(reload, () => {});
  };

  useEffect(() => {
    if (!list) return;
    // Kept per tab, so that every open tab shows a new notification once.
    const { fresh, seen } = freshNotifications(list, window.sessionStorage.getItem(seenKey));
    window.sessionStorage.setItem(seenKey, seen);
    if (!fresh.length) return;
    setPending((ids) => [...ids, ...fresh.map((item) => item.id)]);
    const shown = raiseDesktop(window.Notification, announcement(fresh, t), () => {
      window.focus();
      open(fresh);
    });
    if (shown) onDesktop.current.push(shown);
    // Only a new list can bring something new.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list]);

  const waiting = (list || []).filter((item) => pending.includes(item.id) && !item.readAt);
  const message = announcement(waiting, t);
  const settled = !message;
  useEffect(() => {
    // Desktop messages stay until closed, so those dealt with on the page are taken away.
    if (settled) onDesktop.current.splice(0).forEach((shown) => shown.close());
  }, [settled]);

  return (
    <div className={message ? "ra ra-alert" : "ra"}>
      <div role="status">
        {message && (
          <>
            <strong>{message.title}</strong>
            <p>{message.text}</p>
          </>
        )}
      </div>
      {message && (
        <div className="ra-row">
          <Button variation="primary" size="medium" label={t(RA.NOTIFY_OPEN)} onClick={() => open(waiting)} />
          <Button variation="secondary" size="medium" label={t(RA.CLOSE)} onClick={() => setPending([])} />
        </div>
      )}
    </div>
  );
};

const ServiceAlerts = ({ serviceUrl, tenantId }) => {
  const client = useMemo(() => createReportClient(serviceUrl, session), [serviceUrl]);
  const { data } = useContexts(client, tenantId);
  const limits = data?.contexts?.[0]?.limits;
  // Someone without a campaign to report on gets no notifications, so nothing is asked for.
  if (!limits) return null;
  return (
    <>
      <DesktopAsk />
      <Alerts client={client} tenantId={tenantId} pollSeconds={limits.notificationPollSeconds} />
    </>
  );
};

/** Report notifications on every dashboard page, where the deployment has a report service. */
const ReportAlerts = () => {
  const serviceUrl = reportServiceUrl(window.globalConfigs);
  if (!serviceUrl) return null;
  return <ServiceAlerts serviceUrl={serviceUrl} tenantId={reportTenant(window.globalConfigs, Digit.ULBService.getCurrentTenantId())} />;
};

Alerts.propTypes = { client: PropTypes.object.isRequired, tenantId: PropTypes.string.isRequired, pollSeconds: PropTypes.number.isRequired };
ServiceAlerts.propTypes = { serviceUrl: PropTypes.string.isRequired, tenantId: PropTypes.string.isRequired };

export default ReportAlerts;
