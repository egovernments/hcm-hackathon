/**
 * One country's calendar (/country/:countryKey), every country's (/all), and one campaign opened in the
 * all-countries calendar (/campaigns/:campaignId). Design prototype "#/view/country/…" and "#/view/all".
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { Button } from "@egovernments/digit-ui-components";
import { AssistantPlace } from "../../components/Assistant";
import { previousPage } from "../../components/previousPage";
import { countryPath, ROUTES } from "../../config/routes";
import { getToken } from "../console/session";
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
  const location = useLocation();
  const { campaigns, isLoading, isError, refetch, sample } = useCampaigns();
  const { countries, countryName, resolve } = useCountries(campaigns);
  const [today] = useState(() => todayDay());
  const h1 = useRef(null);

  // One or more countries: /country/nigeria or /country/nigeria,kenya; none is every country.
  const keys = countryKey.split(",").filter(Boolean);
  const name = keys.length ? keys.map((k) => resolve(k).name).join(", ") : t("SHCC_ALL_COUNTRIES_TITLE");
  const overlaps = useOverlaps();
  const mine = useMemo(() => {
    const only = countryKey.split(",").filter(Boolean);
    return (only.length ? campaigns.filter((c) => only.includes(c.countryKey)) : campaigns).map((c) => ({ ...c, overlaps: overlaps.get(c.id) || [] }));
  }, [campaigns, countryKey, overlaps]);
  const running = mine.filter((c) => isRunningOn(c, today)).length;
  // The country filter lists the countries with campaigns, and those in the address even without any, so that
  // /country/kenya stays on Kenya (and says it has none yet) instead of the filter dropping it.
  const listed = useMemo(() => {
    const have = new Set(countries.map((ct) => ct.key));
    const named = countryKey.split(",").filter((k) => k && !have.has(k)).map(resolve);
    return named.length ? [...countries, ...named].sort((a, b) => a.name.localeCompare(b.name)) : countries;
  }, [countries, countryKey, resolve]);

  useEffect(() => {
    document.title = `${name} · ${t("SHCC_APP_TITLE")}`;
  }, [name, t]);
  // A new page: start at the top, with the page's name read out first. Countries picked in the filter
  // keep the focus there, as in the prototype.
  useEffect(() => {
    if (location.state?.keepFocus) return;
    window.scrollTo?.(0, 0);
    h1.current?.focus();
  }, [countryKey, location.state]);

  // Back, as in the prototype: a signed-in partner returns to the console page they came from (Home if
  // they came from elsewhere), so Back never drops them onto the public pages; a visitor returns to the globe.
  const goBack = () => {
    const prev = previousPage() || "";
    if (!getToken()) navigate(ROUTES.HOME);
    else navigate(prev === ROUTES.MY_HOME || prev.startsWith(`${ROUTES.MY_HOME}/`) ? prev : ROUTES.MY_HOME);
  };

  const goCountries = (list) => {
    list.filter((k) => !keys.includes(k)).forEach((k) => track(EVENTS.COUNTRY_SELECTED, { country_code: k }));
    navigate(countryPath(list.join(",")), { state: { keepFocus: true } });
  };

  const heading = (
    <>
      <div className="pl-back">
        <Button variation="link" size="medium" icon="ArrowBack" label={t("SHCC_BACK")} onClick={goBack} />
      </div>
      <div className="pl-country-bar">
        <h1 ref={h1} tabIndex={-1}>
          {name}
        </h1>
        <ul className="pl-stats" aria-label={t("SHCC_SUMMARY")}>
          <li>{n(mine.length, "SHCC_N_CAMPAIGNS")}</li>
          {!keys.length && <li>{n(countries.length, "SHCC_N_COUNTRIES")}</li>}
          <li className="is-live">
            <i aria-hidden="true" />
            {n(running, "SHCC_N_RUNNING_TODAY")}
          </li>
        </ul>
      </div>
    </>
  );

  return (
    <div className="pl">
      <SiteHeader />
      <CalendarBoard
        campaigns={mine}
        status={{ isLoading, isError, refetch, sample, empty: keys.length ? "SHCC_NONE_IN_COUNTRY" : null }}
        heading={heading}
        countries={listed}
        pickedCountries={keys}
        onCountries={goCountries}
        countryName={countryName}
        // A campaign to open on its start date: from /campaigns/:campaignId, or passed by a link to a country
        // page (My Campaigns' "See It on the Calendar").
        openId={campaignId || location.state?.openId || null}
      />
      <AssistantPlace place={keys.length === 1 ? name : null} />
    </div>
  );
};

export default CalendarPage;
