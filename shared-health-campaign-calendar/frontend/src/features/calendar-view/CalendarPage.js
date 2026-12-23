/**
 * One country's calendar (/country/:countryKey), every country's (/all), and one campaign opened in the
 * all-countries calendar (/campaigns/:campaignId). Design prototype "#/view/country/…" and "#/view/all".
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { BackLink, Tag } from "@egovernments/digit-ui-components";
import Assistant from "../../components/Assistant";
import { countryPath, ROUTES } from "../../config/routes";
import { track, EVENTS } from "../../telemetry";
import CalendarBoard from "./CalendarBoard";
import { todayDay } from "./dates";
import { isRunningOn } from "./model";
import SiteHeader from "./SiteHeader";
import { useCalendarText } from "./text";
import { useCampaigns, useCountries, useOverlaps } from "./useCalendarData";
import "./calendarView.css";
import "./planner.css";

const CalendarPage = () => {
  const { countryKey = "", campaignId = null } = useParams();
  const { t, n } = useCalendarText();
  const navigate = useNavigate();
  const { campaigns, isLoading, isError, refetch, sample } = useCampaigns();
  const { countries, countryName, resolve } = useCountries(campaigns);
  const [today] = useState(() => todayDay());
  const h1 = useRef(null);

  const name = countryKey ? resolve(countryKey).name : t("SHCC_ALL_COUNTRIES_TITLE");
  const overlaps = useOverlaps();
  const mine = useMemo(
    () => (countryKey ? campaigns.filter((c) => c.countryKey === countryKey) : campaigns).map((c) => ({ ...c, overlaps: overlaps.get(c.id) || [] })),
    [campaigns, countryKey, overlaps]
  );
  const running = mine.filter((c) => isRunningOn(c, today)).length;

  useEffect(() => {
    document.title = `${name} · ${t("SHCC_APP_TITLE")}`;
  }, [name, t]);
  // A new page: start at the top, with the page's name read out first.
  useEffect(() => {
    window.scrollTo?.(0, 0);
    h1.current?.focus();
  }, [countryKey]);

  const goCountry = (key) => {
    if (key) track(EVENTS.COUNTRY_SELECTED, { country_code: key });
    navigate(countryPath(key));
  };
  const options = [{ key: "", name: t("SHCC_ALL_COUNTRIES_TITLE") }, ...countries.map((c) => ({ key: c.key, name: c.name }))];

  const heading = (
    <>
      <BackLink className="pl-back-link" label={t("SHCC_BACK")} onClick={() => navigate(ROUTES.HOME)} />
      <div className="pl-country-bar">
        <h1 ref={h1} tabIndex={-1}>
          {name}
        </h1>
        <ul className="pl-stats" aria-label={t("SHCC_SUMMARY")}>
          <li>
            <Tag type="monochrome" stroke label={n(mine.length, "SHCC_N_CAMPAIGNS")} />
          </li>
          <li>
            <Tag
              type="monochrome"
              stroke
              label={countryKey ? n(new Set(mine.map((c) => c.organisation)).size, "SHCC_N_ORGANISATIONS") : n(countries.length, "SHCC_N_COUNTRIES")}
            />
          </li>
          <li className="is-live">
            <Tag type="success" showIcon label={n(running, "SHCC_N_RUNNING_TODAY")} />
          </li>
        </ul>
      </div>
    </>
  );

  return (
    <div className="pl">
      <SiteHeader countryPicker={{ options, selected: options.find((o) => o.key === countryKey) || options[0], onPick: goCountry }} />
      <CalendarBoard
        key={countryKey}
        campaigns={mine}
        status={{ isLoading, isError, refetch, sample, empty: countryKey ? "SHCC_NONE_IN_COUNTRY" : null }}
        heading={heading}
        countries={countryKey ? null : countries}
        onCountry={goCountry}
        countryName={countryName}
        openId={campaignId}
      />
      <Assistant place={countryKey ? name : null} />
    </div>
  );
};

export default CalendarPage;
