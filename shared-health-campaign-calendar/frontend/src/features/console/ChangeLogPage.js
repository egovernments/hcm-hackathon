/**
 * Change Log (design prototype ChangeLogPage): every change the partner made to their campaigns in one table,
 * newest first. /my/changes/:campaignId shows one campaign's changes, also after it was deleted.
 */
import { useEffect, useRef } from "react";
import { useOutletContext, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertCard, BreadCrumb, Loader } from "@egovernments/digit-ui-components";
import { ROUTES } from "../../config/routes";
import { toLocale } from "../calendar-view/dates";
import { useWorld } from "../calendar-view/useCalendarData";
import { logRows, stampOf, useChangeLog } from "./changeLog";
import { useConsoleText, useMyCampaigns } from "./useConsole";
import "./my.css";

const ChangeLogPage = () => {
  const { t } = useConsoleText();
  const { i18n } = useTranslation();
  const locale = toLocale(i18n?.language);
  const { campaignId } = useParams();
  const { me } = useOutletContext() || {};
  const h1 = useRef(null);
  const { mine, isLoading: mineLoading } = useMyCampaigns();
  const { resolve } = useWorld();
  const log = useChangeLog(mine, me?.id, campaignId);
  const rows = logRows(log.histories, log.deleted, { t, locale, countryName: (k) => resolve(k).name });
  const one = Boolean(campaignId);
  const name = mine.find((c) => c.id === campaignId)?.name || rows[0]?.campaign || "";

  useEffect(() => {
    document.title = `${t("SHCC_MY_LOG_TITLE")} · ${t("SHCC_APP_TITLE")}`;
    h1.current?.focus();
  }, [t]);

  return (
    <div className="my-page">
      <header className="cs-band cl-band">
        <div>
          <div className="my-crumbs">
            <BreadCrumb
              crumbs={[
                { internalLink: ROUTES.MY_HOME, content: t("SHCC_MY_CRUMB_HOME"), show: true },
                { internalLink: ROUTES.MY_CAMPAIGNS, content: t("SHCC_MY_TITLE"), show: true },
                { content: t("SHCC_MY_LOG_TITLE"), show: true },
              ]}
            />
          </div>
          <h1 ref={h1} tabIndex={-1}>
            {t("SHCC_MY_LOG_TITLE")}
          </h1>
          <p>{one && name ? t("SHCC_MY_LOG_LEAD_FOR", { name }) : t("SHCC_MY_LOG_LEAD")}</p>
        </div>
      </header>

      {log.isError && (
        <div className="my-alert">
          <AlertCard variant="error" label={t("SHCC_MY_LOG_FAILED")} />
        </div>
      )}
      {mineLoading || log.isLoading ? (
        <Loader loaderText={t("SHCC_MY_LOG_LOADING")} />
      ) : rows.length === 0 ? (
        <div className="my-empty">
          <p>{t("SHCC_MY_LOG_NONE")}</p>
        </div>
      ) : (
        <div className="my-table-wrap">
          <table className="my-table cl-table">
            <thead>
              <tr>
                <th scope="col">{t("SHCC_MY_COL_WHEN")}</th>
                {!one && <th scope="col">{t("SHCC_MY_COL_CAMPAIGN")}</th>}
                <th scope="col">{t("SHCC_MY_COL_WHAT")}</th>
                <th scope="col">{t("SHCC_MY_COL_REASON")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td>
                    <time dateTime={new Date(r.time).toISOString()}>{stampOf(r.time, locale)}</time>
                  </td>
                  {!one && <td>{r.campaign}</td>}
                  <td>{r.what}</td>
                  <td>{r.reason || <span className="cl-none">{t("SHCC_MY_NOT_GIVEN")}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default ChangeLogPage;
