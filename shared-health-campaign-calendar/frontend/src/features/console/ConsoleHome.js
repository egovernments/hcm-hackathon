/**
 * The console's landing page (design prototype CalHome): a greeting, a way into a country's calendar, four numbers
 * that jump to their sections, the partner's campaigns, other organisations' campaigns on the same days, updates
 * on the partner's campaigns, and what else is coming up in their country. Built from the calendar's real data only.
 *
 * "Updates" are the changes the calendar service records on the partner's own campaigns (and overlaps it found):
 * following other campaigns one by one is not in the service. What was read is kept in this browser (profileStore).
 */
import { useEffect, useMemo, useRef } from "react";
import { Link, useLocation, useNavigate, useOutletContext } from "react-router-dom";
import { Button, Dropdown, Loader } from "@egovernments/digit-ui-components";
import Assistant from "../../components/Assistant";
import { masterData } from "../../config/masterData";
import { countryPath, ROUTES } from "../../config/routes";
import { fmtRange, todayDay } from "../calendar-view/dates";
import { DiseaseIcon } from "../calendar-view/icons";
import { diseaseOf } from "../calendar-view/model";
import { useCampaigns, useCountries } from "../calendar-view/useCalendarData";
import CampaignCard, { titleOf } from "./CampaignCard";
import FindArt from "./FindArt";
import HistoryList from "./HistoryList";
import { comingUp, jumpTo, keysForCountry, myCounts, sameDays, unreadOf } from "./homeData";
import { Icon } from "./icons";
import { displayName, saveProfile } from "./profileStore";
import { useConsoleText, useHistories, useMyCampaigns } from "./useConsole";

const helloKey = (hour) => (hour < 12 ? "SHCC_CS_HELLO_MORNING" : hour < 17 ? "SHCC_CS_HELLO_AFTERNOON" : "SHCC_CS_HELLO_EVENING");


const Metric = ({ tone, to, label, value, icon, sub, green }) => (
  <li className={`is-${tone}`}>
    <a
      href={`#${to}`}
      onClick={(e) => {
        e.preventDefault();
        jumpTo(to);
      }}
    >
      <span className="cs-m-l">{label}</span>
      <strong>{value}</strong>
      <span className={`cs-m-t${green ? " is-green" : ""}`}>
        <Icon name={icon} size={16} />
        {sub}
      </span>
    </a>
  </li>
);

const ConsoleHome = () => {
  const { t, n } = useConsoleText();
  const navigate = useNavigate();
  const location = useLocation();
  const { me, profile } = useOutletContext() || {};
  const h1 = useRef(null);
  const today = useMemo(() => todayDay(), []);
  const { mine, isLoading: mineLoading } = useMyCampaigns();
  const { campaigns, isLoading: campaignsLoading, isError: campaignsFailed } = useCampaigns();
  const { resolve, countries } = useCountries(campaigns);
  const countryName = (key) => (key ? resolve(key).name : t("SHCC_CS_NO_COUNTRY"));

  useEffect(() => {
    document.title = `${t("SHCC_CS_NAV_HOME")} · ${t("SHCC_APP_TITLE")}`;
    // The bell links here with #cs-updates: open that card; otherwise start at the greeting.
    if (location.hash === "#cs-updates") window.setTimeout(() => jumpTo("cs-updates"), 50);
    else h1.current?.focus();
  }, [t, location.hash]);

  const first = displayName(me, profile).split(/\s+/)[0] || t("SHCC_CS_THERE");
  const counts = myCounts(mine, today);
  const together = sameDays(mine, campaigns, today);
  // The country chosen at first sign-in (kept in this browser): Home shows what is coming up there, else everywhere.
  const myCountry = masterData.Countries.find((c) => c.code === profile?.country);
  const countryKeys = myCountry ? keysForCountry(myCountry.code, campaigns, resolve) : [];
  const where = myCountry?.name || "";
  const coming = comingUp(mine, campaigns, today, countryKeys);
  const recent = useHistories(mine.slice(0, 5));
  const unread = unreadOf(recent.items, profile?.seenAt, Date.now());
  const isNew = (h) => unread.includes(h);
  const markAllRead = () => saveProfile(me?.id, { seenAt: Date.now() });
  const countryOptions = [...new Set(campaigns.map((c) => c.countryKey).filter(Boolean))]
    .map((key) => ({ code: key, name: countryName(key) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const now = new Date();
  const mineSub = [counts.running ? n(counts.running, "SHCC_CS_N_ONGOING") : "", counts.later ? n(counts.later, "SHCC_CS_N_PLANNED") : ""]
    .filter(Boolean)
    .join(", ");

  return (
    <div className="cs-home">
      <header className="cs-band cs-home-band">
        <div>
          <h1 ref={h1} tabIndex={-1}>
            {t(helloKey(now.getHours()), { name: first })}
          </h1>
          <p>{t("SHCC_CS_HOME_LEAD")}</p>
        </div>
      </header>

      <section className="cs-find" aria-labelledby="cs-find-h">
        <FindArt />
        <div>
          <h2 id="cs-find-h">{t("SHCC_CS_FIND_TITLE")}</h2>
          <p>{t("SHCC_CS_FIND_LEAD")}</p>
        </div>
        <div className="cs-find-dd">
          {countryOptions.length > 0 ? (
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
          ) : (
            <Loader className="cs-loader" />
          )}
        </div>
      </section>

      <section className="cs-metrics" aria-labelledby="cs-metrics-h">
        <h2 id="cs-metrics-h" className="cs-sr">
          {t("SHCC_CS_OVERVIEW")}
        </h2>
        <ul>
          <Metric
            tone="orange"
            to="cs-mine"
            label={t("SHCC_CS_METRIC_MINE")}
            value={mine.length}
            icon="calendar"
            sub={mineSub || (mine.length ? t("SHCC_CS_METRIC_ALL_FINISHED") : t("SHCC_CS_METRIC_NONE_YET"))}
          />
          <Metric
            tone="green"
            to="cs-same"
            label={t("SHCC_CS_METRIC_SAME_DAYS")}
            value={together.length}
            icon="together"
            sub={together.length ? t("SHCC_CS_METRIC_SAME_DAYS_SUB") : t("SHCC_CS_NONE_RIGHT_NOW")}
            green={together.length > 0}
          />
          <Metric tone="purple" to="cs-updates" label={t("SHCC_CS_METRIC_UPDATES")} value={unread.length} icon="bell" sub={t("SHCC_CS_METRIC_UPDATES_SUB")} />
          <Metric
            tone="blue"
            to="cs-coming"
            label={t("SHCC_CS_METRIC_COMING")}
            value={coming.length}
            icon="schedule"
            sub={where ? t("SHCC_CS_IN_PLACES", { places: where }) : t("SHCC_CS_IN_ALL_COUNTRIES")}
          />
        </ul>
      </section>

      <section className="cs-sec cs-box" id="cs-mine" tabIndex={-1} aria-labelledby="cs-mine-h">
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
          <div className="cs-none cs-dashed">
            <p>{t("SHCC_CS_NO_CAMPAIGNS_YET")}</p>
          </div>
        )}
      </section>

      <div className="cs-grid">
        <section className="cs-card" id="cs-same" tabIndex={-1} aria-labelledby="cs-together-h">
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
                    <Link className="cs-go" to={countryPath(k.other.countryKey)}>
                      {t("SHCC_CS_VIEW")}
                      <span className="cs-sr"> {titleOf(k.other)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="cs-empty">
                <p className="cs-empty-text">{mine.length ? t("SHCC_CS_SAME_DAYS_NONE") : t("SHCC_CS_SAME_DAYS_ADD_FIRST")}</p>
              </div>
            )}
          </div>
        </section>

        <section className="cs-card" id="cs-updates" tabIndex={-1} aria-labelledby="cs-updates-h">
          <header className="cs-card-head">
            <span className="cs-ic is-purple" aria-hidden="true">
              <Icon name="bell" />
            </span>
            <div>
              <h2 id="cs-updates-h">
                {t("SHCC_CS_UPDATES_TITLE")}
                {unread.length > 0 && <span className="cs-new">{t("SHCC_CS_N_NEW", { count: unread.length })}</span>}
              </h2>
              <p>{t("SHCC_CS_RECENT_LEAD")}</p>
            </div>
          </header>
          <div className="cs-card-body">
            <HistoryList items={recent.items} withCampaign isNew={isNew} empty={recent.isLoading ? t("SHCC_CS_LOADING") : t("SHCC_CS_RECENT_NONE")} />
          </div>
          {/* Clears the dots, the "new" label and the bell's count; the button always stays. */}
          <footer className="cs-card-foot">
            <Button variation="secondary" size="medium" label={t("SHCC_CS_MARK_ALL_READ")} onClick={markAllRead} />
          </footer>
        </section>
      </div>

      <section className="cs-sec cs-box" id="cs-coming" tabIndex={-1} aria-labelledby="cs-coming-h">
        <div className="cs-sec-head">
          <div>
            <h2 id="cs-coming-h">{where ? t("SHCC_CS_COMING_TITLE_IN", { places: where }) : t("SHCC_CS_COMING_TITLE")}</h2>
            <p>{n(coming.length, "SHCC_CS_COMING_LEAD")}</p>
          </div>
          <Button
            variation="secondary"
            size="medium"
            icon="ChevronRight"
            isSuffix
            label={t("SHCC_CS_SEE_ALL_CAMPAIGNS")}
            onClick={() => navigate(countryKeys.length ? countryPath(countryKeys.join(",")) : ROUTES.ALL)}
          />
        </div>
        {coming.length ? (
          <ul className="cs-cards">
            {coming.slice(0, 8).map((c) => (
              <li key={c.id}>
                <CampaignCard
                  c={c}
                  to={countryPath(c.countryKey)}
                  where={countryName(c.countryKey)}
                  sub={c.organisation || t("SHCC_CS_AN_ORGANISATION")}
                  today={today}
                />
              </li>
            ))}
          </ul>
        ) : (
          <div className="cs-none cs-dashed">
            <p>{t("SHCC_CS_COMING_NONE")}</p>
          </div>
        )}
      </section>

      {/* Kalenda answers from the calendar's campaigns, about the partner's country when they chose one. */}
      <Assistant
        place={where || null}
        here={countryKeys[0] || null}
        campaigns={campaignsLoading || campaignsFailed ? null : campaigns}
        countries={countries}
        notYetKey={campaignsFailed ? "SHCC_KALENDA_NO_DATA" : "SHCC_KALENDA_STILL_LOADING"}
      />
    </div>
  );
};

export default ConsoleHome;
