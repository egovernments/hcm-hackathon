/**
 * The public, view-only calendar (design prototype "#/view"): no sign-in needed.
 * Header with search, a hero with the globe, filters on the side, and five views of the same
 * filtered list: day, week, month, year and timeline. Opening a campaign shows its details.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { BASENAME } from "../../config/appConfig";
import { ROUTES } from "../../config/routes";
import { track, EVENTS } from "../../telemetry";
import { fmtLong, fmtMonth, fmtRange, mk, monthName, parts, todayDay, weekStart } from "./dates";
import DetailsPanel from "./DetailsPanel";
import Hero from "./Hero";
import HoverCard from "./HoverCard";
import { DiseaseIcon, Ico } from "./icons";
import { DISEASES, filterCampaigns, span } from "./model";
import Sidebar from "./Sidebar";
import { useCalendarText } from "./text";
import { useCampaigns, useWorld } from "./useCalendarData";
import DayView from "./views/DayView";
import MonthView from "./views/MonthView";
import TimelineView from "./views/TimelineView";
import WeekView from "./views/WeekView";
import YearView from "./views/YearView";
import "./calendarView.css";

export const VIEWS = [
  { key: "day", label: "SHCC_VIEW_DAY", shortcut: "d" },
  { key: "week", label: "SHCC_VIEW_WEEK", shortcut: "w" },
  { key: "month", label: "SHCC_VIEW_MONTH", shortcut: "m" },
  { key: "year", label: "SHCC_VIEW_YEAR", shortcut: "y" },
  { key: "timeline", label: "SHCC_VIEW_TIMELINE", shortcut: "l" },
];

const NO_FILTERS = { organisations: [], sources: [], countries: [] };

const CalendarViewPage = () => {
  const { campaignId } = useParams();
  const { t, n, locale, disease: diseaseLabel, diseaseShort, source: sourceLabel } = useCalendarText();
  const { campaigns, isLoading, isError, refetch, sample } = useCampaigns();
  const { features, failed: worldFailed, resolve } = useWorld();

  const today = useMemo(() => todayDay(), []);
  const [view, setViewState] = useState("month");
  const [cursor, setCursor] = useState(today);
  const [disease, setDiseaseState] = useState("all");
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(NO_FILTERS);
  const [selected, setSelected] = useState(null);
  const [tip, setTip] = useState(null);
  const [toast, setToast] = useState(null);
  const search = useRef(null);
  const lastFocus = useRef(null);
  const closeBtn = useRef(null);
  const opened = useRef(null);

  useEffect(() => {
    document.title = t("SHCC_APP_TITLE");
  }, [t]);

  // A campaign the service sends without a country is grouped as "Country not given"; it is not a country.
  const resolveCountry = useCallback(
    (key) => (key ? resolve(key) : { key: "", code: null, name: t("SHCC_COUNTRY_NOT_GIVEN"), lat: null, lng: null }),
    [resolve, t]
  );
  const countryName = (key) => resolveCountry(key).name;
  const describe = (c) => [diseaseLabel(c.disease), sourceLabel(c.source), countryName(c.countryKey)].join(" ");

  const allCountries = useMemo(() => [...new Set(campaigns.map((c) => c.countryKey).filter(Boolean))], [campaigns]);
  const countries = useMemo(() => {
    const known = allCountries.map(resolveCountry).sort((a, b) => a.name.localeCompare(b.name, locale));
    return campaigns.some((c) => !c.countryKey) ? [...known, resolveCountry("")] : known;
  }, [allCountries, campaigns, resolveCountry, locale]);

  const base = filterCampaigns(campaigns, { query, ...filters }, describe);
  const list = disease === "all" ? base : base.filter((c) => c.disease === disease);
  const mapList = filterCampaigns(campaigns, { query, ...filters, countries: [], disease }, describe);
  const filtersOn = filters.organisations.length + filters.sources.length + filters.countries.length + (query ? 1 : 0) + (disease === "all" ? 0 : 1);

  const setView = (next) => {
    setViewState(next);
    track(EVENTS.CALENDAR_VIEW_CHANGED, { view: next });
  };
  const setDisease = (key) => {
    setDiseaseState(key);
    track(EVENTS.FILTER_APPLIED, { filter_type: "disease", filter_value: key });
  };
  const setFilter = (name, value) => {
    setFilters((f) => ({ ...f, [name]: value }));
    if (name === "countries") {
      if (value.length) track(EVENTS.COUNTRY_SELECTED, { country_code: value[0] });
    } else if (name === "sources") {
      track(EVENTS.FILTER_APPLIED, { filter_type: "source", filter_value: value.join(",") });
    } else {
      track(EVENTS.FILTER_APPLIED, { filter_type: "organisation" });
    }
  };
  const clearAll = () => {
    setFilters(NO_FILTERS);
    setQuery("");
    setDiseaseState("all");
  };

  /* navigation */
  const cp = parts(cursor);
  const step = (dir) => {
    if (view === "day") setCursor(cursor + dir);
    else if (view === "week") setCursor(cursor + dir * 7);
    else if (view === "year") setCursor(mk(cp.y + dir, cp.m, 1));
    else if (view === "timeline") setCursor(mk(cp.y, cp.m + dir * 3, 1));
    else setCursor(mk(cp.y, cp.m + dir, 1));
  };
  const ws = weekStart(cursor);
  const tlEnd = parts(mk(cp.y, cp.m + 6, 0));
  const title =
    view === "day"
      ? fmtLong(cursor, locale)
      : view === "week"
        ? fmtRange(ws, ws + 6, locale)
        : view === "year"
          ? String(cp.y)
          : view === "timeline"
            ? `${monthName(cp.m, locale, "short")} ${cp.y} – ${monthName(tlEnd.m, locale, "short")} ${tlEnd.y}`
            : fmtMonth(cursor, locale);
  const openDay = (d) => {
    setCursor(d);
    setView("day");
  };
  const openWeek = (d) => {
    setCursor(d);
    setView("week");
  };

  /* details */
  const open = (id, from) => {
    lastFocus.current = from || document.activeElement;
    setTip(null);
    setSelected(id);
    const c = campaigns.find((x) => x.id === id);
    if (c) track(EVENTS.CAMPAIGN_VIEWED, { campaign_id: c.id, source: c.source, campaign_type: c.disease });
  };
  const close = () => {
    setSelected(null);
    lastFocus.current?.focus?.();
  };

  // A link to /campaigns/:campaignId opens that campaign once the list is loaded.
  useEffect(() => {
    if (!campaignId || opened.current === campaignId || !campaigns.length) return;
    const c = campaigns.find((x) => x.id === campaignId);
    if (!c) return;
    opened.current = campaignId;
    setCursor(span(c).s);
    open(c.id, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId, campaigns]);

  useEffect(() => {
    if (selected) closeBtn.current?.focus();
  }, [selected]);
  // While the details panel is open the page behind it stays still.
  useEffect(() => {
    if (!selected) return undefined;
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      html.style.overflow = prev;
    };
  }, [selected]);
  useEffect(() => setTip(null), [view, cursor, selected]);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  /* keyboard: Ctrl/Cmd+K search, T today, D/W/M/Y/L views, arrows move, Esc closes */
  useEffect(() => {
    const onKey = (e) => {
      const target = e.target;
      const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        search.current?.focus();
        return;
      }
      if (e.key === "Escape") {
        if (selected) close();
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey || selected) return;
      const key = e.key.toLowerCase();
      const v = VIEWS.find((x) => x.shortcut === key);
      if (key === "t") setCursor(today);
      else if (v) setView(v.key);
      else if (e.key === "ArrowLeft" && !target.closest?.("[role=radiogroup],.hcal-tl")) step(-1);
      else if (e.key === "ArrowRight" && !target.closest?.("[role=radiogroup],.hcal-tl")) step(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const sel = selected ? campaigns.find((c) => c.id === selected) || null : null;
  const tipC = tip ? campaigns.find((c) => c.id === tip.id) || null : null;
  const hover = {
    onTip: (id, e) => setTip({ id, x: e.clientX, y: e.clientY }),
    offTip: () => setTip(null),
  };

  // Like any calendar, the dates are always shown. Loading, errors and "nothing here" are a note above them.
  let notice = null;
  if (isLoading) {
    notice = (
      <div className="hcal-notice" role="status">
        <p>{t("SHCC_LOADING_CAMPAIGNS")}</p>
      </div>
    );
  } else if (isError) {
    notice = (
      <div className="hcal-notice hcal-notice--error" role="alert">
        <p>
          <strong>{t("SHCC_LOAD_FAILED")}</strong> {t("SHCC_LOAD_FAILED_HINT")}
        </p>
        <button type="button" className="hcal-btn hcal-btn--primary" onClick={() => refetch()}>
          {t("SHCC_TRY_AGAIN")}
        </button>
      </div>
    );
  } else if (!campaigns.length) {
    notice = (
      <div className="hcal-notice">
        <p>
          <strong>{t("SHCC_NONE_SHARED")}</strong> {t("SHCC_NONE_SHARED_HINT")}
        </p>
      </div>
    );
  } else if (!list.length) {
    notice = (
      <div className="hcal-notice">
        <p>
          <strong>{t("SHCC_NO_MATCH")}</strong> {t("SHCC_NO_MATCH_HINT")}
        </p>
        <button type="button" className="hcal-btn hcal-btn--ghost" onClick={clearAll}>
          {t("SHCC_CLEAR_FILTERS")}
        </button>
      </div>
    );
  }

  let body;
  if (view === "week") {
    body = <WeekView cursor={cursor} today={today} list={list} countryName={countryName} onOpen={open} />;
  } else if (view === "year") {
    body = <YearView year={cp.y} today={today} list={list} onDay={openDay} />;
  } else if (view === "day") {
    body = <DayView day={cursor} today={today} list={list} countries={countries} onOpen={open} onDay={setCursor} />;
  } else if (view === "timeline") {
    body = <TimelineView from={mk(cp.y, cp.m, 1)} today={today} list={list} countries={countries} onOpen={open} {...hover} />;
  } else {
    body = (
      <MonthView cursor={cursor} today={today} list={list} countryName={countryName} onOpen={open} onDay={openDay} onWeek={openWeek} {...hover} />
    );
  }

  return (
    <div className="hcal">
      <header className="hcal-top">
        <Link className="hcal-brand" to={ROUTES.HOME} aria-label={t("SHCC_HOME_LINK")}>
          <img src={`${BASENAME}/digit-logo.png`} alt="DIGIT" className="hcal-digit" />
          <span className="hcal-brand-rule" aria-hidden="true" />
          <span className="hcal-brand-name">{t("SHCC_APP_TITLE")}</span>
        </Link>
        <div className="hcal-search">
          <Ico name="search" size={18} />
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("SHCC_SEARCH_PLACEHOLDER")}
            aria-label={t("SHCC_SEARCH_PLACEHOLDER")}
          />
          {!query && <kbd aria-hidden="true">Ctrl K</kbd>}
        </div>
      </header>

      <Hero
        list={list}
        mapList={mapList}
        allCountries={allCountries}
        today={today}
        picked={filters.countries.length === 1 ? filters.countries[0] : null}
        onPick={(key) => setFilter("countries", key ? [key] : [])}
        world={worldFailed ? undefined : features}
        resolve={resolve}
      />

      <div className="hcal-shell">
        <Sidebar
          campaigns={campaigns}
          filters={filters}
          setFilter={setFilter}
          countries={countries}
          cursor={cursor}
          today={today}
          list={list}
          sample={sample}
          onPickDay={(d) => {
            setCursor(d);
            if (view === "year") setView("day");
          }}
        />

        <main className="hcal-main" id="main">
          <div className="hcal-bar">
            <div className="hcal-bar-nav">
              <button type="button" className="hcal-btn hcal-btn--ghost" onClick={() => setCursor(today)} title={t("SHCC_TODAY_SHORTCUT")}>
                {t("SHCC_TODAY")}
              </button>
              <button type="button" className="hcal-icon" onClick={() => step(-1)} aria-label={t("SHCC_PREVIOUS")}>
                <Ico name="chevL" />
              </button>
              <button type="button" className="hcal-icon" onClick={() => step(1)} aria-label={t("SHCC_NEXT")}>
                <Ico name="chevR" />
              </button>
              <h2 className="hcal-title" aria-live="polite">
                {title}
              </h2>
            </div>
            <div className="hcal-seg" role="radiogroup" aria-label={t("SHCC_VIEW")}>
              {VIEWS.map((v) => (
                <button
                  key={v.key}
                  type="button"
                  role="radio"
                  aria-checked={view === v.key}
                  className={view === v.key ? "is-on" : ""}
                  onClick={() => setView(v.key)}
                  title={`${t(v.label)} (${v.shortcut.toUpperCase()})`}
                >
                  {t(v.label)}
                </button>
              ))}
            </div>
          </div>

          <div className="hcal-diseases" role="group" aria-label={t("SHCC_DISEASE")}>
            {["all", ...DISEASES.filter((d) => campaigns.some((c) => c.disease === d.key)).map((d) => d.key)].map((key) => {
              const d = key === "all" ? null : DISEASES.find((x) => x.key === key);
              const count = key === "all" ? base.length : base.filter((c) => c.disease === key).length;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={disease === key}
                  className={`hcal-pill${disease === key ? " is-on" : ""}`}
                  style={{ "--c": d?.colour || "#0B4B66", "--t": d?.tint || "#E7F0F4" }}
                  onClick={() => setDisease(key)}
                >
                  <DiseaseIcon k={key} size={16} />
                  {d ? diseaseShort(key) : t("SHCC_ALL")}
                  <span className="hcal-pill-n">{count}</span>
                </button>
              );
            })}
            {filtersOn > 0 && (
              <button type="button" className="hcal-link hcal-clear" onClick={clearAll}>
                {t("SHCC_CLEAR_ALL_FILTERS")}
              </button>
            )}
          </div>

          <p className="hcal-sr" aria-live="polite">
            {!isLoading && !isError ? n(list.length, "SHCC_N_CAMPAIGNS_SHOWN") : ""}
          </p>
          {notice}
          <div className="hcal-view" aria-busy={isLoading || undefined}>
            {body}
          </div>
        </main>
      </div>

      <footer className="hcal-foot">
        <Link to={ROUTES.PRIVACY}>{t("SHCC_NAV_PRIVACY")}</Link>
      </footer>

      {tip && tipC && <HoverCard c={tipC} x={tip.x} y={tip.y} today={today} countryName={countryName} />}
      {sel && <div className="hcal-scrim" onClick={close} aria-hidden="true" />}
      {sel && <DetailsPanel key={sel.id} c={sel} today={today} countryName={countryName} closeRef={closeBtn} onClose={close} onToast={setToast} />}
      {toast && (
        <div className="hcal-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
};

export default CalendarViewPage;
