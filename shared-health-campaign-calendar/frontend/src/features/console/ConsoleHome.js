/**
 * The console's landing page (design prototype CalHome): a greeting, a way into a country's calendar, the
 * partner's numbers, their campaigns, other organisations' campaigns on the same days, the latest changes to
 * their campaigns, and what else is coming up. Built from the calendar's real data only.
 */
import { useEffect, useMemo, useRef } from "react";
import { Link, useNavigate, useOutletContext } from "react-router-dom";
import { Button, Card, CardText, Dropdown, Loader, MetricCard } from "@egovernments/digit-ui-components";
import Assistant from "../../components/Assistant";
import { countryPath, ROUTES } from "../../config/routes";
import { fmtRange, todayDay } from "../calendar-view/dates";
import { DiseaseIcon } from "../calendar-view/icons";
import { diseaseOf } from "../calendar-view/model";
import { useCampaigns, useWorld } from "../calendar-view/useCalendarData";
import CampaignCard, { titleOf } from "./CampaignCard";
import HistoryList from "./HistoryList";
import { comingUp, countriesOf, myCounts, sameDays } from "./homeData";
import { Icon } from "./icons";
import { useConsoleText, useHistories, useMyCampaigns } from "./useConsole";

const helloKey = (hour) => (hour < 12 ? "SHCC_CS_HELLO_MORNING" : hour < 17 ? "SHCC_CS_HELLO_AFTERNOON" : "SHCC_CS_HELLO_EVENING");

const ConsoleHome = () => {
  const { t, n } = useConsoleText();
  const navigate = useNavigate();
  const { me } = useOutletContext() || {};
  const h1 = useRef(null);
  const today = useMemo(() => todayDay(), []);
  const { mine, isLoading: mineLoading } = useMyCampaigns();
  const { campaigns } = useCampaigns();
  const { resolve } = useWorld();
  const countryName = (key) => (key ? resolve(key).name : t("SHCC_CS_NO_COUNTRY"));

  useEffect(() => {
    document.title = `${t("SHCC_CS_NAV_HOME")} · ${t("SHCC_APP_TITLE")}`;
    h1.current?.focus();
  }, [t]);

  const first = String(me?.name || "").trim().split(/\s+/)[0] || t("SHCC_CS_THERE");
  const counts = myCounts(mine, today);
  const together = sameDays(mine, campaigns, today);
  const coming = comingUp(mine, campaigns, today);
  const myCountries = countriesOf(mine);
  const where = myCountries.map(countryName).join(", ");
  const recent = useHistories(mine.slice(0, 5));
  const countryOptions = [...new Set(campaigns.map((c) => c.countryKey).filter(Boolean))]
    .map((key) => ({ code: key, name: countryName(key) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const now = new Date();

  return (
    <div className="cs-home">
      <header className="cs-head">
        <p className="cs-day">{now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</p>
        <h1 ref={h1} tabIndex={-1}>
          {t(helloKey(now.getHours()), { name: first })}
        </h1>
        <p>{t("SHCC_CS_HOME_LEAD")}</p>
      </header>

      <section className="cs-find" aria-labelledby="cs-find-h">
        <div>
          <h2 id="cs-find-h">{t("SHCC_CS_FIND_TITLE")}</h2>
          <p>{t("SHCC_CS_FIND_LEAD")}</p>
        </div>
        <div className="cs-find-dd">
          {countryOptions.length > 0 && (
            <Dropdown
              option={countryOptions}
              optionKey="name"
              selected={undefined}
              placeholder={t("SHCC_CS_FIND_PLACEHOLDER")}
              select={(o) => navigate(countryPath(o.code))}
              isSearchable
              ariaLabel={t("SHCC_CS_FIND_TITLE")}
              t={(x) => x}
            />
          )}
          <Link className="cs-link" to={ROUTES.ALL}>
            {t("SHCC_CS_SEE_ALL_CAMPAIGNS")}
          </Link>
        </div>
      </section>

      <section className="cs-metrics" aria-labelledby="cs-metrics-h">
        <h2 id="cs-metrics-h" className="cs-sr">
          {t("SHCC_CS_OVERVIEW")}
        </h2>
        <MetricCard
          className="cs-metric-card"
          layout="1*3"
          withDivider
          metrics={[
            {
              value: String(mine.length),
              description: t("SHCC_CS_METRIC_MINE"),
              status: "neutral",
              statusmessage: t("SHCC_CS_METRIC_MINE_SUB", { running: counts.running, later: counts.later }),
            },
            {
              value: String(together.length),
              description: t("SHCC_CS_METRIC_SAME_DAYS"),
              status: "neutral",
              statusmessage: together.length ? t("SHCC_CS_METRIC_SAME_DAYS_SUB") : t("SHCC_CS_NONE_RIGHT_NOW"),
            },
            {
              value: String(coming.length),
              description: t("SHCC_CS_METRIC_COMING"),
              status: "neutral",
              statusmessage: where ? t("SHCC_CS_IN_PLACES", { places: where }) : t("SHCC_CS_IN_ALL_COUNTRIES"),
            },
          ]}
        />
      </section>

      <section className="cs-sec" aria-labelledby="cs-mine-h">
        <div className="cs-sec-head">
          <div>
            <h2 id="cs-mine-h">{t("SHCC_CS_MY_CAMPAIGNS")}</h2>
            <p>{t("SHCC_CS_MY_CAMPAIGNS_LEAD", { org: me?.organisation || t("SHCC_CS_YOUR_ORGANISATION") })}</p>
          </div>
          <div className="cs-sec-cta">
            {mine.length > 0 && <Button variation="secondary" label={t("SHCC_CS_VIEW_ALL_MINE")} onClick={() => navigate(ROUTES.MY_CAMPAIGNS)} />}
            <Button variation="primary" icon="Add" label={t("SHCC_CS_ADD_CAMPAIGN")} onClick={() => navigate(ROUTES.MY_ADD)} />
          </div>
        </div>
        {mineLoading ? (
          <Loader className="cs-loader" loaderText={t("SHCC_CS_LOADING")} />
        ) : mine.length ? (
          <ul className="cs-cards">
            {mine.slice(0, 4).map((c) => (
              <li key={c.id}>
                <CampaignCard c={c} to={`/campaigns/${encodeURIComponent(c.id)}`} where={countryName(c.countryKey)} today={today} />
              </li>
            ))}
          </ul>
        ) : (
          <Card className="cs-none">
            <CardText>{t("SHCC_CS_NO_CAMPAIGNS_YET")}</CardText>
          </Card>
        )}
      </section>

      <div className="cs-grid">
        <Card className="cs-card" role="region" aria-labelledby="cs-together-h">
          <header className="cs-card-head">
            <span className="cs-ic is-green" aria-hidden="true">
              <Icon name="together" />
            </span>
            <div>
              <h2 id="cs-together-h">{t("SHCC_CS_SAME_DAYS_TITLE")}</h2>
              <p>{t("SHCC_CS_SAME_DAYS_LEAD")}</p>
            </div>
          </header>
          <div className="cs-card-body">
            {together.length ? (
              <ul className="cs-list">
                {together.map((k) => (
                  <li key={k.id}>
                    <span className="cs-pair" aria-hidden="true">
                      {[k.mine, k.other].map((c) => (
                        <span key={c.id} style={{ background: diseaseOf(c.disease).tint, color: diseaseOf(c.disease).colour }}>
                          <DiseaseIcon k={c.disease} size={18} />
                        </span>
                      ))}
                    </span>
                    <div className="cs-list-text">
                      <strong>{t("SHCC_CS_BY_ORG", { what: titleOf(k.other), org: k.other.organisation || t("SHCC_CS_AN_ORGANISATION") })}</strong>
                      <span>{t("SHCC_CS_SAME_DAYS_AS", { what: titleOf(k.mine), dates: fmtRange(k.from, k.to), place: countryName(k.other.countryKey) })}</span>
                    </div>
                    <Link className="cs-go" to={`/campaigns/${encodeURIComponent(k.other.id)}`}>
                      {t("SHCC_CS_SEE_DETAILS")}
                      <span className="cs-sr"> {titleOf(k.other)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <CardText className="cs-empty-text">{mine.length ? t("SHCC_CS_SAME_DAYS_NONE") : t("SHCC_CS_SAME_DAYS_ADD_FIRST")}</CardText>
            )}
          </div>
        </Card>

        <Card className="cs-card" role="region" aria-labelledby="cs-recent-h">
          <header className="cs-card-head">
            <span className="cs-ic is-blue" aria-hidden="true">
              <Icon name="history" />
            </span>
            <div>
              <h2 id="cs-recent-h">{t("SHCC_CS_RECENT_TITLE")}</h2>
              <p>{t("SHCC_CS_RECENT_LEAD")}</p>
            </div>
          </header>
          <div className="cs-card-body">
            <HistoryList items={recent.items} withCampaign empty={recent.isLoading ? t("SHCC_CS_LOADING") : t("SHCC_CS_RECENT_NONE")} />
          </div>
        </Card>
      </div>

      <section className="cs-sec" aria-labelledby="cs-coming-h">
        <div className="cs-sec-head">
          <div>
            <h2 id="cs-coming-h">{where ? t("SHCC_CS_COMING_TITLE_IN", { places: where }) : t("SHCC_CS_COMING_TITLE")}</h2>
            <p>{n(coming.length, "SHCC_CS_COMING_LEAD")}</p>
          </div>
          <Link className="cs-all" to={myCountries.length === 1 ? countryPath(myCountries[0]) : ROUTES.ALL}>
            {t("SHCC_CS_SEE_ALL_CAMPAIGNS")}
            <Icon name="chevR" size={18} />
          </Link>
        </div>
        {coming.length ? (
          <ul className="cs-cards">
            {coming.slice(0, 8).map((c) => (
              <li key={c.id}>
                <CampaignCard
                  c={c}
                  to={`/campaigns/${encodeURIComponent(c.id)}`}
                  where={countryName(c.countryKey)}
                  sub={c.organisation || t("SHCC_CS_AN_ORGANISATION")}
                  today={today}
                />
              </li>
            ))}
          </ul>
        ) : (
          <Card className="cs-none">
            <CardText>{t("SHCC_CS_COMING_NONE")}</CardText>
          </Card>
        )}
      </section>

      <Assistant place={null} notYetKey="SHCC_CS_KALENDA_NOT_YET" />
    </div>
  );
};

export default ConsoleHome;
