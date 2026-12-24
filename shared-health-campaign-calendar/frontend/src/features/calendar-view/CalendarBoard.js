/**
 * The calendar of a country page and of the all-countries page (design prototype "#/view/country/…"):
 * the filter panel on the left; on the right the page's heading, then one card with the Date field,
 * "Back to today", the Day / Week / Month / Year switch and the view. Opening a campaign shows its details.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCard, Button, Loader, Toast, Toggle } from "@egovernments/digit-ui-components";
import { track, EVENTS } from "../../telemetry";
import DatePick from "./DatePick";
import { fmtField, fmtLong, fmtMonth, fmtRange, mk, parts, weekStart } from "./dates";
import DetailsPanel from "./DetailsPanel";
import FilterPanel from "./FilterPanel";
import HoverCard from "./HoverCard";
import { Ico } from "./icons";
import { filterCampaigns, span } from "./model";
import { usePlaceIds } from "./PlaceFilter";
import { useCalendarText } from "./text";
import DayView from "./views/DayView";
import MonthView from "./views/MonthView";
import WeekView from "./views/WeekView";
import YearView from "./views/YearView";
import { useToday } from "./useToday";

export const VIEWS = [
  { key: "day", label: "SHCC_VIEW_DAY", shortcut: "d" },
  { key: "week", label: "SHCC_VIEW_WEEK", shortcut: "w" },
  { key: "month", label: "SHCC_VIEW_MONTH", shortcut: "m" },
  { key: "year", label: "SHCC_VIEW_YEAR", shortcut: "y" },
];

const NO_FILTERS = { diseases: [], types: [], organisations: [], sources: [], regions: [], districts: [] };
/** How long a short note (Toast) stays. */
const TOAST_MS = 3200;

/**
 * campaigns: every campaign of the page (one country, or all); the filters narrow them.
 * countries: the countries to choose from; pickedCountries: the page's countries. Picking countries calls onCountries.
 * openId: a campaign to open once it is loaded (the /campaigns/:campaignId address).
 */
const CalendarBoard = ({ campaigns, status, heading, countries = null, pickedCountries = [], onCountries, countryName, openId = null }) => {
  const { t, n, locale } = useCalendarText();
  const { isLoading, isError, refetch, sample, empty } = status;

  const today = useToday();
  const [view, setViewState] = useState("month");
  const [cursor, setCursor] = useState(today);
  // Past midnight, a calendar still on yesterday's "today" moves with it; one moved to another day stays there.
  const lastToday = useRef(today);
  useEffect(() => {
    const before = lastToday.current;
    lastToday.current = today;
    if (before !== today) setCursor((day) => (day === before ? today : day));
  }, [today]);
  const [picked, setPicked] = useState(null);
  const [pickOpen, setPickOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState(NO_FILTERS);
  const [selected, setSelected] = useState(null);
  const [tip, setTip] = useState(null);
  const [toast, setToast] = useState(null); // { id, label, type }
  const lastFocus = useRef(null);
  const closeBtn = useRef(null);
  const dateField = useRef(null);
  const filterToggle = useRef(null);
  const opened = useRef(null);

  const inPlaces = usePlaceIds(filters);
  const base = filterCampaigns(campaigns, { organisations: filters.organisations, sources: filters.sources }).filter(
    (c) => !inPlaces.ids || inPlaces.ids.has(c.id),
  );
  const list = base.filter(
    (c) => (!filters.diseases.length || filters.diseases.includes(c.disease)) && (!filters.types.length || filters.types.includes(c.intervention)),
  );
  const filtersOn = filters.diseases.length + filters.types.length + filters.organisations.length + filters.sources.length + filters.regions.length + filters.districts.length;

  const setView = (next) => {
    setViewState(next);
    setPicked(null);
    track(EVENTS.CALENDAR_VIEW_CHANGED, { view: next });
  };
  const setFilter = (name, value) => {
    // The multi-selects report their selection again when it is set from here (Clear all): that is not a new choice.
    if (value.length === filters[name].length && value.every((v) => filters[name].includes(v))) return;
    setFilters((f) => ({ ...f, [name]: value }));
    if (name === "diseases") track(EVENTS.FILTER_APPLIED, { filter_type: "disease", filter_value: value.join(",") });
    else if (name === "types") track(EVENTS.FILTER_APPLIED, { filter_type: "campaign_type", filter_value: value.join(",") });
    else if (name === "sources") track(EVENTS.FILTER_APPLIED, { filter_type: "source", filter_value: value.join(",") });
    else if (name === "regions" || name === "districts") track(EVENTS.FILTER_APPLIED, { filter_type: "place", filter_value: value.join(",") });
    else track(EVENTS.FILTER_APPLIED, { filter_type: "organisation" });
  };
  // Another country on the page: the states and districts picked were the last one's.
  const onlyCountry = pickedCountries.length === 1 ? pickedCountries[0] : "";
  useEffect(() => setFilters((f) => (f.regions.length || f.districts.length ? { ...f, regions: [], districts: [] } : f)), [onlyCountry]);
  const clearAll = () => setFilters(NO_FILTERS);

  /* dates */
  const cp = parts(cursor);
  const tp = parts(today);
  const step = (dir) => {
    setPicked(null);
    if (view === "day") setCursor(cursor + dir);
    else if (view === "week") setCursor(cursor + dir * 7);
    else if (view === "year") setCursor(mk(cp.y + dir, cp.m, 1));
    else setCursor(mk(cp.y, cp.m + dir, 1));
  };
  const ws = weekStart(cursor);
  const title =
    view === "day" ? fmtLong(cursor, locale) : view === "week" ? fmtRange(ws, ws + 6, locale) : view === "year" ? String(cp.y) : fmtMonth(cursor, locale);
  // "Back to today" only helps once you have moved away from today.
  const showsToday =
    view === "day"
      ? cursor === today
      : view === "week"
        ? ws === weekStart(today)
        : view === "year"
          ? cp.y === tp.y
          : cp.y === tp.y && cp.m === tp.m;
  const backToToday = () => {
    setCursor(today);
    setPicked(null);
    setTimeout(() => dateField.current?.focus(), 0);
  };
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

  // The /campaigns/:campaignId address opens that campaign once the list is loaded.
  useEffect(() => {
    if (!openId || opened.current === openId || !campaigns.length) return;
    const c = campaigns.find((x) => x.id === openId);
    if (!c) return;
    opened.current = openId;
    setCursor(span(c).s);
    open(c.id, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, campaigns]);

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
  // A short note (DIGIT Toast), gone after a few seconds. type: success | warning | error. The Toast restarts its
  // timer whenever onClose changes, so onClose keeps its identity; each note gets its own Toast (key).
  const showToast = useCallback((label, type = "success") => setToast({ id: Date.now(), label, type }), []);
  const hideToast = useCallback(() => setToast(null), []);

  // The date picker closes on a click outside it, and on Esc (back to the Date field).
  useEffect(() => {
    if (!pickOpen) return undefined;
    const outside = (e) => {
      if (!e.target.closest?.(".hcal-datebox")) setPickOpen(false);
    };
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setPickOpen(false);
      dateField.current?.focus();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [pickOpen]);

  // On small screens the filters slide in over the calendar; Esc closes them.
  const closeFilters = () => {
    setFiltersOpen(false);
    filterToggle.current?.focus();
  };
  useEffect(() => {
    if (!filtersOpen) return undefined;
    document.querySelector(".hcal-side .hcal-filter-close")?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") closeFilters();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [filtersOpen]);

  /* keyboard: T today, D/W/M/Y views, arrows move, Esc closes the details */
  useEffect(() => {
    const onKey = (e) => {
      const target = e.target;
      if (e.key === "Escape") {
        if (selected) close();
        return;
      }
      const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      if (typing || e.metaKey || e.ctrlKey || e.altKey || selected || pickOpen) return;
      const key = e.key.toLowerCase();
      const v = VIEWS.find((x) => x.shortcut === key);
      const inGroup = target.closest?.("[role=radiogroup],[role=group]");
      if (key === "t") backToToday();
      else if (v) setView(v.key);
      else if (e.key === "ArrowLeft" && !inGroup) step(-1);
      else if (e.key === "ArrowRight" && !inGroup) step(1);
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

  // Loading, errors and "nothing shared here" are a note above the dates; no campaign matching the filters
  // takes the place of the view, as in the prototype.
  let notice = null;
  if (isLoading || inPlaces.loading) {
    notice = <Loader variant="Basic" loaderText={t("SHCC_LOADING_CAMPAIGNS")} />;
  } else if (isError || inPlaces.failed) {
    notice = (
      <AlertCard
        variant="error"
        label={t("SHCC_LOAD_FAILED")}
        text={t("SHCC_LOAD_FAILED_HINT")}
        additionalElements={[<Button key="retry" variation="primary" size="medium" icon="Restore" label={t("SHCC_TRY_AGAIN")} onClick={() => refetch()} />]}
      />
    );
  } else if (!campaigns.length) {
    notice = <AlertCard variant="default" label={t(empty || "SHCC_NONE_SHARED")} text={t("SHCC_NONE_SHARED_HINT")} />;
  }
  const noMatch = !isLoading && !isError && !inPlaces.loading && !inPlaces.failed && campaigns.length > 0 && !list.length;

  let body;
  if (noMatch) {
    body = (
      <div className="hcal-empty">
        <h2>{t("SHCC_NO_MATCH")}</h2>
        <p>{t("SHCC_NO_MATCH_HINT")}</p>
        <Button variation="primary" size="medium" label={t("SHCC_CLEAR_FILTERS")} onClick={clearAll} />
      </div>
    );
  } else if (view === "week") {
    body = <WeekView cursor={cursor} today={today} list={list} countryName={countryName} onOpen={open} picked={picked} />;
  } else if (view === "year") {
    body = <YearView year={cp.y} today={today} list={list} onDay={openDay} />;
  } else if (view === "day") {
    body = <DayView day={cursor} today={today} list={list} countryName={countryName} onOpen={open} onDay={setCursor} />;
  } else {
    body = (
      <MonthView
        cursor={cursor}
        today={today}
        list={list}
        countryName={countryName}
        onOpen={open}
        onDay={openDay}
        onWeek={openWeek}
        picked={picked}
        {...hover}
      />
    );
  }

  return (
    <div className={`hcal hcal--embedded${filtersOpen ? " is-filters" : ""}`}>
      <div className="hcal-shell">
        <FilterPanel
          campaigns={campaigns}
          base={base}
          filters={filters}
          setFilter={setFilter}
          filtersOn={filtersOn}
          onClearAll={clearAll}
          countries={countries}
          picked={pickedCountries}
          onCountries={onCountries}
          onClose={closeFilters}
          sample={sample}
        />

        <main className="hcal-main" id="main">
          {heading}
          <button ref={filterToggle} type="button" className="hcal-filter-toggle" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(true)}>
            <Ico name="filterFilled" size={18} />
            {filtersOn > 0 ? t("SHCC_FILTER_N", { count: filtersOn }) : t("SHCC_FILTER")}
          </button>

          <div className="hcal-panel">
            <div className="hcal-bar">
              <div className="hcal-pick">
                <div className={`hcal-datebox is-${view}`}>
                  <h2 className="hcal-sr" aria-live="polite">
                    {title}
                  </h2>
                  <span className="hcal-datefield-label" id="hcal-datefield-l">
                    {t("SHCC_DATE")}
                  </span>
                  <button
                    ref={dateField}
                    type="button"
                    className="hcal-datefield"
                    aria-haspopup="dialog"
                    aria-expanded={pickOpen}
                    aria-controls="hcal-pick-pop"
                    aria-labelledby="hcal-datefield-l hcal-datefield-v"
                    onClick={() => setPickOpen(!pickOpen)}
                  >
                    <span id="hcal-datefield-v">{fmtField(cursor, locale)}</span>
                    <Ico name="calendar" size={20} />
                  </button>
                  {pickOpen && (
                    <div id="hcal-pick-pop" className="hcal-pick-pop" role="dialog" aria-label={t("SHCC_PICK_A_DATE")}>
                      <DatePick
                        mode={view === "year" ? "year" : view === "month" ? "month" : "day"}
                        cursor={cursor}
                        today={today}
                        list={list}
                        onPick={(d) => {
                          setCursor(d);
                          setPicked(view === "day" || view === "week" ? d : null);
                          setPickOpen(false);
                          dateField.current?.focus();
                        }}
                      />
                    </div>
                  )}
                </div>
                {!showsToday && (
                  <span className="hcal-nav-today">
                    <Button
                      variation="secondary"
                      size="medium"
                      icon="Today"
                      label={t("SHCC_BACK_TO_TODAY")}
                      ariaLabel={t("SHCC_BACK_TO_TODAY")}
                      title={t("SHCC_TODAY_SHORTCUT")}
                      onClick={backToToday}
                    />
                  </span>
                )}
              </div>
              <div className="hcal-viewtoggle" role="radiogroup" aria-label={t("SHCC_VIEW")}>
                <Toggle
                  name="hcal-view"
                  options={VIEWS.map((v) => ({ code: v.key, name: t(v.label) }))}
                  optionsKey="name"
                  selectedOption={view}
                  onSelect={(key) => setView(key)}
                />
              </div>
            </div>

            <p className="hcal-sr" aria-live="polite">
              {!isLoading && !isError ? n(list.length, "SHCC_N_CAMPAIGNS_SHOWN") : ""}
            </p>
            {notice && <div className="hcal-notice">{notice}</div>}
            <div className="hcal-view" aria-busy={isLoading || undefined}>
              {body}
            </div>
          </div>
        </main>
      </div>

      {tip && tipC && <HoverCard c={tipC} x={tip.x} y={tip.y} today={today} countryName={countryName} />}
      {sel && <div className="hcal-scrim" onClick={close} aria-hidden="true" />}
      {sel && (
        <DetailsPanel
          key={sel.id}
          c={sel}
          today={today}
          countryName={countryName}
          closeRef={closeBtn}
          onClose={close}
          onToast={showToast}
          canOpen={(id) => campaigns.some((c) => c.id === id)}
          onOpen={(id) => open(id, lastFocus.current)}
        />
      )}
      {toast && (
        <div className="hcal-toast-layer">
          <Toast key={toast.id} type={toast.type} label={toast.label} transitionTime={TOAST_MS} onClose={hideToast} />
        </div>
      )}
    </div>
  );
};

export default CalendarBoard;
