/**
 * The campaigns the partner added (design prototype "My Campaigns"): as cards or as a table, with a side panel
 * that shows a campaign's details and its history. Campaigns come from search with mine: true.
 */
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCard,
  Button,
  Card,
  CardText,
  ErrorMessage,
  Loader,
  SummaryCard,
  Tab,
  TableBody,
  TableCell,
  TableHeader,
  TableMain,
  TableRow,
  Tag,
  Toggle,
} from "@egovernments/digit-ui-components";
import { ROUTES } from "../../config/routes";
import { calendarApi } from "../../services/calendarApi";
import { fmtRange, todayDay } from "../calendar-view/dates";
import { diseaseOf, sourceOf, span, statusOf, STATUS_LABEL } from "../calendar-view/model";
import { useWorld } from "../calendar-view/useCalendarData";
import { titleOf, useTiming } from "./CampaignCard";
import HistoryList from "./HistoryList";
import { useConsoleText, useMyCampaigns } from "./useConsole";

const CampaignPanel = ({ c, countryName, today, onClose }) => {
  const { t } = useConsoleText();
  const [tab, setTab] = useState("details");
  const title = useRef(null);
  const history = useQuery({
    queryKey: ["campaign-history", c.id, "all"],
    queryFn: () => calendarApi.getCampaignHistory(c.id, 50),
    enabled: tab === "history",
  });
  useEffect(() => {
    title.current?.focus();
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const { s, e } = span(c);
  const rows = [
    ["SHCC_CS_FIELD_NAME", c.name],
    ["SHCC_CS_FIELD_TYPE", c.intervention || "—"],
    ["SHCC_CS_FIELD_COUNTRY", countryName(c.countryKey)],
    ["SHCC_CS_FIELD_DATES", fmtRange(s, e)],
    ["SHCC_CS_FIELD_STATUS", t(STATUS_LABEL[statusOf(c, today)])],
    ["SHCC_CS_FIELD_ORGANISATION", c.organisation || "—"],
    ["SHCC_CS_FIELD_FROM", t(sourceOf(c.source).label)],
    ["SHCC_CS_FIELD_AREAS", c.areaCount ?? "—"],
  ];
  const tabs = [
    { code: "details", name: t("SHCC_CS_TAB_DETAILS") },
    { code: "history", name: t("SHCC_CS_TAB_HISTORY") },
  ];
  return (
    <div className="cs-scrim" onMouseDown={(ev) => ev.target === ev.currentTarget && onClose()}>
      <aside className="cs-panel" role="dialog" aria-modal="true" aria-labelledby="cs-panel-h">
        <div className="cs-panel-head">
          <h2 id="cs-panel-h" ref={title} tabIndex={-1}>
            {titleOf(c)}
          </h2>
          <Button variation="teritiary" size="medium" icon="Close" label="" ariaLabel={t("SHCC_CLOSE")} onClick={onClose} />
        </div>
        <Tab
          className="cs-tabs"
          showNav
          configNavItems={tabs}
          configItemKey="code"
          configDisplayKey="name"
          activeLink={tab}
          setActiveLink={setTab}
        >
          <div className="cs-pane" role="tabpanel" aria-labelledby={`tab-${tab}`}>
            {tab === "details" ? (
              <>
                <SummaryCard
                  className="cs-summary"
                  type="secondary"
                  layout={1}
                  sections={[{ fieldPairs: rows.map(([k, v]) => ({ label: t(k), value: String(v), inline: true })) }]}
                />
                <Link className="cs-link" to={`/campaigns/${encodeURIComponent(c.id)}`}>
                  {t("SHCC_CS_OPEN_ON_CALENDAR")}
                </Link>
              </>
            ) : history.isLoading ? (
              <Loader className="cs-loader" loaderText={t("SHCC_CS_LOADING")} />
            ) : history.isError ? (
              <ErrorMessage message={t("SHCC_CS_HISTORY_FAILED")} showIcon />
            ) : (
              <HistoryList items={history.data?.History || []} empty={t("SHCC_CS_HISTORY_NONE")} />
            )}
          </div>
        </Tab>
      </aside>
    </div>
  );
};

const MyCampaignsPage = () => {
  const { t, n } = useConsoleText();
  const navigate = useNavigate();
  const location = useLocation();
  const h1 = useRef(null);
  const today = todayDay();
  const timing = useTiming();
  const { mine, isLoading, isError, refetch } = useMyCampaigns();
  const { resolve } = useWorld();
  const countryName = (key) => (key ? resolve(key).name : t("SHCC_CS_NO_COUNTRY"));
  const [layout, setLayout] = useState("cards");
  const [open, setOpen] = useState(null);
  const [added, setAdded] = useState(location.state?.added || "");
  const opener = useRef(null);

  useEffect(() => {
    document.title = `${t("SHCC_CS_NAV_MY_CAMPAIGNS")} · ${t("SHCC_APP_TITLE")}`;
    h1.current?.focus();
  }, [t]);

  const openPanel = (c, el) => {
    opener.current = el;
    setOpen(c);
  };
  const closePanel = () => {
    setOpen(null);
    opener.current?.focus?.();
  };
  const addCampaign = () => navigate(ROUTES.MY_ADD);

  return (
    <div className="cs-my">
      <div className="cs-page-head">
        <h1 ref={h1} tabIndex={-1}>
          {t("SHCC_CS_NAV_MY_CAMPAIGNS")}
        </h1>
        <Button label={t("SHCC_CS_ADD_CAMPAIGN")} variation="primary" icon="Add" onClick={addCampaign} />
      </div>

      {added && (
        <AlertCard
          className="cs-alert-card"
          variant="success"
          label={t("SHCC_CS_ADDED_BANNER", { name: added })}
          additionalElements={[<Button key="dismiss" variation="link" label={t("SHCC_CS_DISMISS")} onClick={() => setAdded("")} />]}
          inline
        />
      )}

      <div className="cs-h2-row">
        <h2>{t("SHCC_CS_ON_THE_CALENDAR")}</h2>
        <span className="cs-count">{n(mine.length, "SHCC_CS_N_CAMPAIGNS")}</span>
        {mine.length > 0 && (
          <div className="cs-views" role="group" aria-label={t("SHCC_CS_SHOW_AS")}>
            <Toggle
              name="cs-layout"
              numberOfToggleItems={2}
              options={[
                { code: "cards", name: t("SHCC_CS_AS_CARDS") },
                { code: "table", name: t("SHCC_CS_AS_TABLE") },
              ]}
              optionsKey="name"
              selectedOption={layout}
              onSelect={setLayout}
            />
          </div>
        )}
      </div>

      {isLoading ? (
        <Loader className="cs-loader" loaderText={t("SHCC_CS_LOADING")} />
      ) : isError ? (
        <AlertCard
          className="cs-alert-card"
          variant="error"
          label={t("SHCC_CS_MINE_FAILED")}
          additionalElements={[<Button key="retry" label={t("SHCC_CS_TRY_AGAIN")} variation="secondary" onClick={() => refetch()} />]}
        />
      ) : !mine.length ? (
        <Card className="cs-none">
          <CardText>{t("SHCC_CS_NO_CAMPAIGNS_YET")}</CardText>
          <Button label={t("SHCC_CS_ADD_CAMPAIGN")} variation="secondary" icon="Add" onClick={addCampaign} />
        </Card>
      ) : layout === "cards" ? (
        <ul className="cs-cards">
          {mine.map((c) => {
            const d = diseaseOf(c.disease);
            const { s, e } = span(c);
            const live = s <= today && e >= today;
            return (
              <li key={c.id}>
                <Card className="cs-mycard" style={{ "--c": d.colour, "--t": d.tint }} onClick={(ev) => openPanel(c, ev.currentTarget)}>
                  <span className="cs-mycard-band">
                    <span>{t(d.label)}</span>
                    <Tag className="cs-camp-st" type={live ? "success" : "monochrome"} label={timing(s, e, today)} />
                  </span>
                  <span className="cs-mycard-body">
                    <strong>{titleOf(c)}</strong>
                    <span>
                      {countryName(c.countryKey)} · {fmtRange(s, e)}
                    </span>
                    <span>{c.name}</span>
                    <span className="cs-mycard-src">{t("SHCC_CS_FROM_SOURCE", { source: t(sourceOf(c.source).label) })}</span>
                  </span>
                </Card>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="cs-table-wrap">
          <TableMain className="cs-table">
            <TableHeader>
              <TableRow>
                <TableCell isHeader>{t("SHCC_CS_FIELD_NAME")}</TableCell>
                <TableCell isHeader>{t("SHCC_CS_FIELD_COUNTRY")}</TableCell>
                <TableCell isHeader>{t("SHCC_CS_FIELD_DATES")}</TableCell>
                <TableCell isHeader>{t("SHCC_CS_FIELD_FROM")}</TableCell>
                <TableCell isHeader>
                  <span className="cs-sr">{t("SHCC_CS_ACTIONS")}</span>
                </TableCell>
              </TableRow>
            </TableHeader>
            <TableBody>
              {mine.map((c) => {
                const { s, e } = span(c);
                return (
                  <TableRow key={c.id}>
                    <TableCell
                      columnType="custom"
                      cellData={
                        <>
                          <span className="cs-t-name">{titleOf(c)}</span>
                          <span className="cs-t-sub">{c.name}</span>
                        </>
                      }
                    />
                    <TableCell columnType="custom" cellData={countryName(c.countryKey)} />
                    <TableCell columnType="custom" cellData={fmtRange(s, e)} />
                    <TableCell columnType="custom" cellData={t(sourceOf(c.source).label)} />
                    <TableCell
                      columnType="custom"
                      cellData={
                        <Button
                          variation="secondary"
                          size="small"
                          label={t("SHCC_CS_VIEW_DETAILS")}
                          ariaLabel={`${t("SHCC_CS_VIEW_DETAILS")} ${titleOf(c)}`}
                          onClick={(ev) => openPanel(c, ev.currentTarget)}
                        />
                      }
                    />
                  </TableRow>
                );
              })}
            </TableBody>
          </TableMain>
        </div>
      )}

      {open && <CampaignPanel c={open} countryName={countryName} today={today} onClose={closePanel} />}
    </div>
  );
};

export default MyCampaignsPage;
