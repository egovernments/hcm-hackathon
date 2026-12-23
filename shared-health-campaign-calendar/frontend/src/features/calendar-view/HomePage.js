/**
 * The public home page (design prototype "#/view"): text on the left with a country search, a live
 * globe on the right. Picking a country, on the globe or in the search, opens its calendar.
 * Campaigns whose country the service does not know are on the all-countries page, linked from here.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button, Dropdown, Switch, Toggle } from "@egovernments/digit-ui-components";
import Assistant from "../../components/Assistant";
import { countryPath, ROUTES } from "../../config/routes";
import { track, EVENTS } from "../../telemetry";
import { todayDay } from "./dates";
import Globe from "./Globe";
import { countryColours, DISEASES, isRunningOn } from "./model";
import SiteHeader from "./SiteHeader";
import { useCalendarText } from "./text";
import { useCampaigns, useCountries } from "./useCalendarData";
import "./calendarView.css";
import "./planner.css";

/** The globe and its key: each disease in the key filters the globe; so does "Running today". */
export const HeroGlobe = ({ campaigns, countries, world, today, onPick }) => {
  const { t, n, diseaseShort } = useCalendarText();
  const [hover, setHover] = useState(null);
  const [only, setOnly] = useState(null);
  const [liveOnly, setLiveOnly] = useState(false);

  const shown = useMemo(
    () => campaigns.filter((c) => c.countryKey && (!only || c.disease === only) && (!liveOnly || isRunningOn(c, today))),
    [campaigns, only, liveOnly, today]
  );
  const onMap = countries.filter((ct) => ct.code && ct.lat !== null && shown.some((c) => c.countryKey === ct.key));
  const keyOf = (code) => countries.find((c) => c.code === code)?.key;
  const info = new Map();
  countryColours(shown, today).forEach((value, key) => {
    const code = countries.find((c) => c.key === key)?.code;
    if (code) info.set(code, value);
  });

  const kinds = DISEASES.filter((d) => campaigns.some((c) => c.disease === d.key));
  // The key's colours, one CSS variable per Toggle option (the first option is "All diseases").
  const swatches = Object.fromEntries(kinds.map((d, i) => [`--k${i + 2}`, d.map]));

  const live = campaigns.filter((c) => isRunningOn(c, today) && (!only || c.disease === only));
  const filtered = Boolean(only) || liveOnly;
  const placesOf = (list) => new Set(list.map((c) => c.countryKey).filter(Boolean)).size;
  const count = filtered
    ? t(liveOnly ? "SHCC_GLOBE_COUNT_LIVE" : "SHCC_GLOBE_COUNT", {
        campaigns: n(shown.length, only ? "SHCC_N_KIND_CAMPAIGNS" : "SHCC_N_CAMPAIGNS", { kind: only ? diseaseShort(only) : "" }),
        countries: n(placesOf(shown), "SHCC_N_COUNTRIES"),
      })
    : t("SHCC_GLOBE_COUNT_TODAY", { campaigns: n(live.length, "SHCC_N_CAMPAIGNS"), countries: n(placesOf(live), "SHCC_N_COUNTRIES") });

  const tip = (code) => {
    const key = keyOf(code);
    const mine = shown.filter((c) => c.countryKey === key);
    const group = (running) =>
      DISEASES.map((d) => ({ d, count: mine.filter((c) => c.disease === d.key && isRunningOn(c, today) === running).length })).filter((x) => x.count);
    const row = ({ d, count: k }) => (
      <li key={d.key}>
        <i style={{ background: d.map }} />
        {diseaseShort(d.key)}
        {k > 1 && <b> ×{k}</b>}
      </li>
    );
    const running = group(true);
    const later = group(false);
    return (
      <div className="pl-tipcard">
        <strong>
          {countries.find((c) => c.code === code)?.name} <span>· {n(mine.length, "SHCC_N_CAMPAIGNS")}</span>
        </strong>
        {running.length > 0 && (
          <>
            <span className="pl-tip-grp is-live">
              <b />
              {t("SHCC_RUNNING_TODAY")}
            </span>
            <ul className="pl-tip-dz">{running.map(row)}</ul>
          </>
        )}
        {later.length > 0 && (
          <>
            <span className="pl-tip-grp">{t(running.length ? "SHCC_LATER" : "SHCC_COMING_UP_OR_DONE")}</span>
            <ul className="pl-tip-dz">{later.map(row)}</ul>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="pl-globe">
      <p className="pl-globe-count" aria-live="polite">
        <i aria-hidden="true" />
        {count}
      </p>
      {world !== undefined && (
        <Globe
          world={world}
          countries={onMap}
          info={info}
          picked={null}
          hover={hover}
          onHover={setHover}
          onPick={(code) => {
            const key = keyOf(code);
            if (key) onPick(key);
          }}
          tip={tip}
          turnOnHover={false}
        />
      )}
      <div className="pl-key" role="group" aria-label={t("SHCC_SHOW_ON_GLOBE")} style={swatches}>
        <Toggle
          name="pl-key-disease"
          additionalWrapperClass="pl-key-kinds"
          options={[{ code: "all", name: t("SHCC_ALL_DISEASES") }, ...kinds.map((d) => ({ code: d.key, name: diseaseShort(d.key) }))]}
          optionsKey="name"
          selectedOption={only || "all"}
          onSelect={(code) => setOnly(code === "all" ? null : code)}
        />
        <Switch className="pl-key-live" label={t("SHCC_RUNNING_TODAY")} isCheckedInitially={liveOnly} onToggle={(on) => setLiveOnly(on)} />
      </div>
      {/* Always takes its space, so the key never shifts under the pointer. */}
      <div className="pl-key-clear" hidden={!filtered}>
        <Button
          variation="link"
          size="medium"
          label={t("SHCC_SHOW_ALL")}
          onClick={() => {
            setOnly(null);
            setLiveOnly(false);
          }}
        />
      </div>
    </div>
  );
};

const HomePage = () => {
  const { t, n } = useCalendarText();
  const navigate = useNavigate();
  const { campaigns, isLoading, isError, refetch } = useCampaigns();
  const { world, countries } = useCountries(campaigns);
  const [today] = useState(() => todayDay());
  const h1 = useRef(null);

  useEffect(() => {
    document.title = t("SHCC_APP_TITLE");
  }, [t]);

  const goCountry = (key) => {
    track(EVENTS.COUNTRY_SELECTED, { country_code: key });
    navigate(countryPath(key));
  };
  const options = countries.map((c) => ({ key: c.key, name: c.name }));
  const noCountry = campaigns.filter((c) => !c.countryKey).length;

  return (
    <div className="hcal pl">
      <a
        className="pl-skip"
        href="#pl-main"
        onClick={(e) => {
          e.preventDefault();
          h1.current?.focus();
        }}
      >
        {t("SHCC_SKIP_TO_CONTENT")}
      </a>
      <SiteHeader />
      <main id="pl-main">
        <section className="pl-home" aria-labelledby="pl-h1">
          <div className="pl-home-text">
            <div className="pl-home-intro">
              <p className="pl-eyebrow">{t("SHCC_APP_TITLE")}</p>
              <h1 id="pl-h1" ref={h1} tabIndex={-1}>
                {t("SHCC_HOME_TITLE")}
              </h1>
              <p className="pl-hero-sub">{t("SHCC_HOME_SUB")}</p>
              <div className="pl-find">
                <span className="pl-label" id="pl-find-l">
                  {t("SHCC_FIND_COUNTRY_TITLE")}
                </span>
                <p className="pl-find-hint">{t("SHCC_FIND_COUNTRY_HINT")}</p>
                <Dropdown
                  option={options}
                  optionKey="name"
                  selected={undefined}
                  placeholder={t("SHCC_TYPE_COUNTRY")}
                  select={(o) => goCountry(o.key)}
                  isSearchable
                  ariaLabel={t("SHCC_FIND_COUNTRY_TITLE")}
                  t={(x) => x}
                  disabled={!options.length}
                />
                {isLoading && <p className="pl-find-note">{t("SHCC_LOADING_CAMPAIGNS")}</p>}
                {isError && (
                  <div className="pl-find-note is-error" role="alert">
                    {t("SHCC_LOAD_FAILED")} <Button variation="link" size="medium" label={t("SHCC_TRY_AGAIN")} onClick={() => refetch()} />
                  </div>
                )}
                {!isLoading && !isError && !campaigns.length && <p className="pl-find-note">{t("SHCC_NONE_SHARED")}</p>}
                {noCountry > 0 && <p className="pl-find-note">{n(noCountry, "SHCC_N_WITHOUT_COUNTRY")}</p>}
                <Link className="pl-all-link" to={ROUTES.ALL}>
                  {n(campaigns.length, "SHCC_SEE_ALL_CAMPAIGNS")}
                </Link>
              </div>
            </div>
          </div>
          <div className="pl-home-globe">
            <HeroGlobe campaigns={campaigns} countries={countries} world={world} today={today} onPick={goCountry} />
          </div>
        </section>
      </main>
      <footer className="hcal-foot">
        <Link to={ROUTES.PRIVACY}>{t("SHCC_NAV_PRIVACY")}</Link>
      </footer>
      <Assistant />
    </div>
  );
};

export default HomePage;
