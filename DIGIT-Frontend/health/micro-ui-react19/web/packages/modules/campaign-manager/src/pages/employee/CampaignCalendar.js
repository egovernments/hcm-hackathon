import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, Loader } from "@egovernments/digit-ui-components";
import useCampaignCalendar from "../../hooks/useCampaignCalendar";
import { I18N_KEYS } from "../../utils/i18nKeyConstants";
import { calendarText } from "../../utils/campaignCalendarText";
import {
  addMonths,
  buildMonthWeeks,
  campaignsInRange,
  dayKeyToDate,
  isDayKey,
  isMonthKey,
  layoutWeek,
  resolveNewCampaignDates,
  toDayKey,
} from "../../utils/campaignCalendar";

const KEYS = I18N_KEYS.CAMPAIGN_CALENDAR;
const MAX_LANES = 4;

const STATUSES = [
  { code: "drafted", label: KEYS.HCM_CALENDAR_STATUS_DRAFTED },
  { code: "creating", label: KEYS.HCM_CALENDAR_STATUS_CREATING },
  { code: "created", label: KEYS.HCM_CALENDAR_STATUS_CREATED },
  { code: "failed", label: KEYS.HCM_CALENDAR_STATUS_FAILED },
];

/** Date formatter in the user's language. DIGIT locales look like "en_IN"; Intl needs "en-IN". */
const createFormatter = (options) => {
  const locale = Digit.StoreData.getCurrentLanguage()?.replace("_", "-");
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat(locale, options);
  } catch (e) {
    formatter = new Intl.DateTimeFormat("en-GB", options);
  }
  return (dayKey) => formatter.format(dayKeyToDate(dayKey));
};

const CalendarWeek = ({ week, month, today, campaigns, selection, onSelectDay, onSelectCampaign, formatDay, text }) => {
  const { bars, hiddenByDay } = useMemo(() => layoutWeek(campaigns, week, MAX_LANES), [campaigns, week]);

  return (
    <div className="campaign-calendar__week">
      {week.map((day, col) => {
        const isSelected = !!selection && day >= selection.start && day <= selection.end;
        const classes = [
          "campaign-calendar__day",
          day.startsWith(month) ? "" : "campaign-calendar__day--outside",
          day === today ? "campaign-calendar__day--today" : "",
          isSelected ? "campaign-calendar__day--selected" : "",
        ];
        return (
          <button
            key={day}
            type="button"
            className={classes.filter(Boolean).join(" ")}
            style={{ gridColumn: col + 1 }}
            aria-pressed={isSelected}
            aria-current={day === today ? "date" : undefined}
            aria-label={text(KEYS.HCM_CALENDAR_DAY_LABEL, { date: formatDay(day), total: campaignsInRange(campaigns, day, day).length })}
            onClick={() => onSelectDay(day)}
          >
            <span className="campaign-calendar__day-number">{Number(day.slice(8))}</span>
          </button>
        );
      })}
      {bars.map(({ campaign, lane, startCol, span, continuesBefore, continuesAfter }) => (
        <button
          key={campaign.id}
          type="button"
          className={[
            "campaign-calendar__bar",
            `campaign-calendar__bar--${campaign.status}`,
            continuesBefore ? "campaign-calendar__bar--continues-before" : "",
            continuesAfter ? "campaign-calendar__bar--continues-after" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          style={{ gridColumn: `${startCol + 1} / span ${span}`, gridRow: lane + 2 }}
          title={campaign.campaignName}
          aria-label={`${campaign.campaignName}, ${formatDay(campaign.startDay)} – ${formatDay(campaign.endDay)}`}
          onClick={() => onSelectCampaign(campaign)}
        >
          {campaign.campaignName}
        </button>
      ))}
      {hiddenByDay.map((total, col) =>
        total > 0 ? (
          <button
            key={`more-${week[col]}`}
            type="button"
            className="campaign-calendar__more"
            style={{ gridColumn: col + 1, gridRow: MAX_LANES + 2 }}
            aria-label={text(KEYS.HCM_CALENDAR_MORE_LABEL, { total, date: formatDay(week[col]) })}
            onClick={() => onSelectDay(week[col], true)}
          >
            {text(KEYS.HCM_CALENDAR_MORE, { total })}
          </button>
        ) : null
      )}
    </div>
  );
};

/**
 * Month view of every campaign in the tenant, whoever created it. Selecting a campaign or a range
 * of days shows what already runs then, and starts a new campaign on the same dates.
 *
 * The month and the selection live in the URL, so a view can be shared as a link and survives
 * going to a campaign and back.
 */
const CampaignCalendar = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tenantId = Digit.ULBService.getCurrentTenantId();
  const today = toDayKey(Date.now());

  const monthParam = searchParams.get("month");
  const month = isMonthKey(monthParam) ? monthParam : today.slice(0, 7);
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  const selection = isDayKey(from) && isDayKey(to) && from <= to ? { start: from, end: to } : null;

  const [isChoosingEnd, setIsChoosingEnd] = useState(false);
  const [typeFilter, setTypeFilter] = useState("");
  const [hiddenStatuses, setHiddenStatuses] = useState([]);

  const weeks = useMemo(() => buildMonthWeeks(month), [month]);
  // Widen the search to the selection, so the list stays complete after moving to another month
  const gridStart = weeks[0][0];
  const gridEnd = weeks[weeks.length - 1][6];
  const firstDay = selection && selection.start < gridStart ? selection.start : gridStart;
  const lastDay = selection && selection.end > gridEnd ? selection.end : gridEnd;
  const { data: campaigns, isFetching, isPlaceholderData, isError, refetch } = useCampaignCalendar({ tenantId, firstDay, lastDay });

  const text = (key, values) => calendarText(t, key, values);
  const formatDay = useMemo(() => createFormatter({ day: "numeric", month: "short", year: "numeric" }), []);
  const formatMonth = useMemo(() => createFormatter({ month: "long", year: "numeric" }), []);
  const formatWeekday = useMemo(() => createFormatter({ weekday: "short" }), []);

  const types = useMemo(
    () => [...new Set([...(campaigns || []).map((c) => c.projectType), typeFilter].filter(Boolean))].sort(),
    [campaigns, typeFilter]
  );
  const visibleCampaigns = useMemo(
    () => (campaigns || []).filter((c) => (!typeFilter || c.projectType === typeFilter) && c.status !== "cancelled" && !hiddenStatuses.includes(c.status)),
    [campaigns, typeFilter, hiddenStatuses]
  );
  const selectedCampaigns = selection ? campaignsInRange(visibleCampaigns, selection.start, selection.end) : [];
  const newDates = selection ? resolveNewCampaignDates(selection.start, selection.end, today) : null;

  const updateView = (changes) => {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        Object.entries(changes).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key)));
        return next;
      },
      { replace: true }
    );
  };

  const selectDay = (day, singleDay = false) => {
    if (!singleDay && isChoosingEnd && selection && day > selection.start) {
      updateView({ month, from: selection.start, to: day });
      setIsChoosingEnd(false);
      return;
    }
    updateView({ month, from: day, to: day });
    setIsChoosingEnd(!singleDay);
  };

  const selectCampaign = (campaign) => {
    updateView({ month, from: campaign.startDay, to: campaign.endDay });
    setIsChoosingEnd(false);
  };

  const clearSelection = () => {
    updateView({ from: null, to: null });
    setIsChoosingEnd(false);
  };

  const toggleStatus = (code) =>
    setHiddenStatuses((previous) => (previous.includes(code) ? previous.filter((c) => c !== code) : [...previous, code]));

  const openCampaign = (campaign) =>
    navigate(`/${window.contextPath}/employee/campaign/view-details?campaignNumber=${campaign.campaignNumber}&tenantId=${tenantId}`);

  const addCampaign = () => {
    const query = newDates ? `?startDate=${newDates.startDate}&endDate=${newDates.endDate}` : "";
    navigate(`/${window.contextPath}/employee/campaign/create-campaign${query}`);
  };

  const formatRange = (start, end) => (start === end ? formatDay(start) : `${formatDay(start)} – ${formatDay(end)}`);

  return (
    <main className="campaign-calendar">
      <h1 className="campaign-calendar__title">{text(KEYS.HCM_CAMPAIGN_CALENDAR)}</h1>
      <p className="campaign-calendar__description">{text(KEYS.HCM_CALENDAR_DESC)}</p>

      <div className="campaign-calendar__toolbar">
        <div className="campaign-calendar__month-nav">
          <button
            type="button"
            className="campaign-calendar__nav-button"
            aria-label={text(KEYS.HCM_CALENDAR_PREVIOUS_MONTH)}
            onClick={() => updateView({ month: addMonths(month, -1) })}
          >
            ‹
          </button>
          <h2 className="campaign-calendar__month" aria-live="polite">
            {formatMonth(`${month}-01`)}
          </h2>
          <button
            type="button"
            className="campaign-calendar__nav-button"
            aria-label={text(KEYS.HCM_CALENDAR_NEXT_MONTH)}
            onClick={() => updateView({ month: addMonths(month, 1) })}
          >
            ›
          </button>
          <button type="button" className="campaign-calendar__today-button" onClick={() => updateView({ month: today.slice(0, 7) })}>
            {text(KEYS.HCM_CALENDAR_TODAY)}
          </button>
        </div>
        <div className="campaign-calendar__filters">
          <div className="campaign-calendar__statuses" role="group" aria-label={text(KEYS.HCM_CALENDAR_STATUS)}>
            {STATUSES.map(({ code, label }) => (
              <button
                key={code}
                type="button"
                className="campaign-calendar__status"
                aria-pressed={!hiddenStatuses.includes(code)}
                onClick={() => toggleStatus(code)}
              >
                <span className={`campaign-calendar__swatch campaign-calendar__bar--${code}`} aria-hidden="true" />
                {text(label)}
              </button>
            ))}
          </div>
          <label className="campaign-calendar__type">
            {text(KEYS.HCM_CALENDAR_CAMPAIGN_TYPE)}
            <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="">{text(KEYS.HCM_CALENDAR_ALL_TYPES)}</option>
              {types.map((type) => (
                <option key={type} value={type}>
                  {t(type)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {isError && (
        <div className="campaign-calendar__error" role="alert">
          <span>{text(KEYS.HCM_CALENDAR_LOAD_ERROR)}</span>
          <Button variation="secondary" size="medium" label={text(KEYS.HCM_CALENDAR_RETRY)} onClick={() => refetch()} />
        </div>
      )}

      <div className="campaign-calendar__layout">
        <div className="campaign-calendar__grid" aria-busy={isFetching}>
          <div className="campaign-calendar__weekdays" aria-hidden="true">
            {weeks[0].map((day) => (
              <span key={day}>{formatWeekday(day)}</span>
            ))}
          </div>
          {weeks.map((week) => (
            <CalendarWeek
              key={week[0]}
              week={week}
              month={month}
              today={today}
              campaigns={visibleCampaigns}
              selection={selection}
              onSelectDay={selectDay}
              onSelectCampaign={selectCampaign}
              formatDay={formatDay}
              text={text}
            />
          ))}
          {isFetching && (!campaigns || isPlaceholderData) && (
            <div className="campaign-calendar__loading">
              <Loader variant="PageLoader" loaderText={text(KEYS.HCM_CALENDAR_LOADING)} />
            </div>
          )}
        </div>

        <aside className="campaign-calendar__panel" aria-live="polite">
          <h2 className="campaign-calendar__panel-title">
            {selection ? formatRange(selection.start, selection.end) : text(KEYS.HCM_CALENDAR_SELECT_DATES)}
          </h2>
          {!selection && <p>{text(KEYS.HCM_CALENDAR_SELECT_DATES_HINT)}</p>}
          {selection && isChoosingEnd && <p>{text(KEYS.HCM_CALENDAR_SELECT_END_HINT)}</p>}
          {selection && campaigns && !isPlaceholderData && (
            <>
              <p className="campaign-calendar__panel-count">
                {selectedCampaigns.length > 0
                  ? text(KEYS.HCM_CALENDAR_IN_RANGE, { total: selectedCampaigns.length })
                  : text(KEYS.HCM_CALENDAR_NONE_IN_RANGE)}
              </p>
              <ul className="campaign-calendar__list">
                {selectedCampaigns.map((campaign) => {
                  const status = STATUSES.find(({ code }) => code === campaign.status);
                  return (
                    <li key={campaign.id} className="campaign-calendar__list-item">
                      <strong>{campaign.campaignName}</strong>
                      <span>{formatRange(campaign.startDay, campaign.endDay)}</span>
                      <span>
                        {t(campaign.projectType)} · {status ? text(status.label) : campaign.status}
                      </span>
                      <button
                        type="button"
                        className="campaign-calendar__link"
                        aria-label={`${text(KEYS.HCM_CALENDAR_OPEN_CAMPAIGN)}: ${campaign.campaignName}`}
                        onClick={() => openCampaign(campaign)}
                      >
                        {text(KEYS.HCM_CALENDAR_OPEN_CAMPAIGN)}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {selection && (
            <p className="campaign-calendar__note">
              {newDates
                ? text(KEYS.HCM_CALENDAR_NEW_DATES, { start: formatDay(newDates.startDate), end: formatDay(newDates.endDate) })
                : text(KEYS.HCM_CALENDAR_DATES_TOO_EARLY)}
              {newDates?.startMoved && ` ${text(KEYS.HCM_CALENDAR_START_MOVED)}`}
            </p>
          )}
          <Button
            id="campaign-calendar-add-campaign"
            variation="primary"
            size="large"
            icon="Add"
            label={text(KEYS.HCM_CALENDAR_ADD_CAMPAIGN)}
            isDisabled={!!selection && !newDates}
            onClick={addCampaign}
          />
          {selection && (
            <button type="button" className="campaign-calendar__link" onClick={clearSelection}>
              {text(KEYS.HCM_CALENDAR_CLEAR)}
            </button>
          )}
        </aside>
      </div>
    </main>
  );
};

export default CampaignCalendar;
