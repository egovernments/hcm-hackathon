/**
 * The public home page (design prototype "#/view"): text on the left with a country search, a live
 * globe on the right. Picking a country, on the globe or in the search, opens its calendar.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button, Dropdown } from "@egovernments/digit-ui-components";
import Assistant from "../../components/Assistant";
import { countryPath } from "../../config/routes";
import { track, EVENTS } from "../../telemetry";
import { todayDay } from "./dates";
import Globe from "./Globe";
import { countryColours, DISEASES, isRunningOn, span } from "./model";
import SiteHeader from "./SiteHeader";
import { useCalendarText } from "./text";
import { useCampaigns, useCountries } from "./useCalendarData";
import "./calendarView.css";
import "./planner.css";
import { namesOnly } from "../../localization/enDigitLibrary";

/**
 * The globe and its key (as in the prototype): each disease in the key shows only that disease on the globe,
 * "Running today" only what runs today; press again to undo. "Show all" clears both.
 */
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

  // The five campaign kinds always; "Other" only when a campaign is of no listed kind.
  const kinds = DISEASES.filter((d) => d.key !== "other" || campaigns.some((c) => c.disease === "other"));

  const live = campaigns.filter((c) => isRunningOn(c, today) && (!only || c.disease === only));
  const filtered = Boolean(only) || liveOnly;
  const placesOf = (list) => new Set(list.map((c) => c.countryKey).filter(Boolean)).size;
  const count = filtered
    ? t(liveOnly ? "SHCC_GLOBE_COUNT_LIVE" : "SHCC_GLOBE_COUNT", {
        campaigns: n(shown.length, only ? "SHCC_N_KIND_CAMPAIGNS" : "SHCC_N_CAMPAIGNS", { kind: only ? diseaseShort(only) : "" }),
        countries: n(placesOf(shown), "SHCC_N_COUNTRIES"),
      })
    : t("SHCC_GLOBE_COUNT_TODAY", { campaigns: n(live.length, "SHCC_N_CAMPAIGNS"), countries: n(placesOf(live), "SHCC_N_COUNTRIES") });

  // As in the prototype: three plain groups (running today, not started yet, already over), each disease
  // with its count, for example "Polio - 2 campaigns".
  const tip = (code) => {
    const key = keyOf(code);
    const mine = shown.filter((c) => c.countryKey === key);
    const when = (c) => (isRunningOn(c, today) ? "now" : span(c).s > today ? "soon" : "done");
    const group = (w) => DISEASES.map((d) => ({ d, count: mine.filter((c) => c.disease === d.key && when(c) === w).length })).filter((x) => x.count);
    const row = ({ d, count: k }) => (
      <li key={d.key}>
        <i style={{ background: d.map }} />
        {t("SHCC_GLOBE_TIP_ROW", { kind: diseaseShort(d.key), campaigns: n(k, "SHCC_N_CAMPAIGNS") })}
      </li>
    );
    const groups = [
      { w: "now", label: "SHCC_RUNNING_TODAY", live: true },
      { w: "soon", label: "SHCC_COMING_UP" },
      { w: "done", label: "SHCC_FINISHED" },
    ].map((g) => ({ ...g, rows: group(g.w) }));
    return (
      <div className="pl-tipcard">
        <strong>
          {countries.find((c) => c.code === code)?.name} <span>· {n(mine.length, "SHCC_N_CAMPAIGNS")}</span>
        </strong>
        {groups
          .filter((g) => g.rows.length)
          .map((g) => (
            <Fragment key={g.w}>
              <span className={`pl-tip-grp${g.live ? " is-live" : ""}`}>
                {g.live && <b />}
                {t(g.label)}
              </span>
              <ul className="pl-tip-dz">{g.rows.map(row)}</ul>
            </Fragment>
          ))}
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
      <div className="pl-key" role="group" aria-label={t("SHCC_SHOW_ON_GLOBE")}>
        {kinds.map((d) => (
          <button
            key={d.key}
            type="button"
            aria-pressed={only === d.key}
            className={only === d.key ? "is-on" : ""}
            onClick={() => setOnly(only === d.key ? null : d.key)}
          >
            <i style={{ background: d.map }} aria-hidden="true" />
            {diseaseShort(d.key)}
          </button>
        ))}
        <button type="button" aria-pressed={liveOnly} className={`pl-key-live${liveOnly ? " is-on" : ""}`} onClick={() => setLiveOnly(!liveOnly)}>
          <i aria-hidden="true" />
          {t("SHCC_RUNNING_TODAY")}
        </button>
      </div>
      {/* Always takes its space, so the key never shifts under the pointer. */}
      <button
        type="button"
        className="pl-key-clear"
        hidden={!filtered}
        onClick={() => {
          setOnly(null);
          setLiveOnly(false);
        }}
      >
        {t("SHCC_SHOW_ALL")}
      </button>
    </div>
  );
};

const HomePage = () => {
  const { t } = useCalendarText();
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
                  t={namesOnly(t)}
                />
                {isLoading && <p className="pl-find-note">{t("SHCC_LOADING_CAMPAIGNS")}</p>}
                {isError && (
                  <div className="pl-find-note is-error" role="alert">
                    {t("SHCC_LOAD_FAILED")} <Button variation="link" size="medium" label={t("SHCC_TRY_AGAIN")} onClick={() => refetch()} />
                  </div>
                )}
                {!isLoading && !isError && !campaigns.length && <p className="pl-find-note">{t("SHCC_NONE_SHARED")}</p>}
              </div>
            </div>
          </div>
          <div className="pl-home-globe">
            <HeroGlobe campaigns={campaigns} countries={countries} world={world} today={today} onPick={goCountry} />
          </div>
        </section>
      </main>
      <Assistant
        campaigns={isLoading || isError ? null : campaigns}
        countries={countries}
        notYetKey={isError ? "SHCC_KALENDA_NO_DATA" : "SHCC_KALENDA_STILL_LOADING"}
      />
    </div>
  );
};

export default HomePage;
