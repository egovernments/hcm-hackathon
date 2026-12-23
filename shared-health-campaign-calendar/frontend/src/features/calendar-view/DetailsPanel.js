import { useEffect, useRef, useState } from "react";
import { Button, SummaryCard, TextInput, Timeline } from "@egovernments/digit-ui-components";
import { getConfig } from "../../config/appConfig";
import { calendarApi } from "../../services/calendarApi";
import { track, EVENTS } from "../../telemetry";
import { fmtRange, isoOf } from "./dates";
import { DiseaseIcon, Ico } from "./icons";
import { boundariesCsv, diseaseOf, download, googleCalendarUrl, outlookCalendarUrl, span, statusOf, titleOf, toIcs } from "./model";
import OverlapList from "./OverlapList";
import { OrgBadge, SourceTag, StatusTag } from "./parts";
import { useCalendarText } from "./text";
import { useCampaignAreas } from "./useCalendarData";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Where "Open in …" goes: HCM Console for HCM campaigns, else the plan link the owner gave. */
export const openLink = (c) => {
  if (c.source === "hcm") {
    const hcm = getConfig("HCM_CONSOLE_URL");
    return hcm && c.campaignNumber ? `${hcm}/employee/campaign/view-details?campaignNumber=${encodeURIComponent(c.campaignNumber)}` : null;
  }
  return c.planUrl || null;
};

/** Side panel with everything about one campaign (prototype "Details"). Esc or the close button closes it. */
const DetailsPanel = ({ c, today, countryName, closeRef, onClose, onToast, canOpen = () => false, onOpen }) => {
  const { t, n, locale, organisation, disease, source, sourceShort } = useCalendarText();
  const { areas, isLoading: areasLoading } = useCampaignAreas(c);
  const d = diseaseOf(c.disease);
  const sp = span(c);
  const status = statusOf(c, today);
  const multi = c.rounds.length > 1;
  const nextIdx = Math.max(0, c.rounds.findIndex((r) => r.e >= today));
  const link = openLink(c);
  const title = titleOf(c);
  const country = countryName(c.countryKey);

  const [follow, setFollow] = useState("idle"); // idle | form | saving | on
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const emailRef = useRef(null);

  useEffect(() => {
    if (follow === "form") emailRef.current?.focus();
  }, [follow]);

  const place = [areas.join(", "), c.countryKey ? country : ""].filter(Boolean).join(", ");
  const describe = (campaign, i) => ({
    title: campaign.rounds.length > 1 ? t("SHCC_EVENT_TITLE_ROUND", { name: titleOf(campaign), n: i + 1 }) : titleOf(campaign),
    place,
    body: t("SHCC_EVENT_BODY", {
      what: campaign.name || disease(campaign.disease),
      organisation: organisation(campaign),
      source: sourceShort(campaign.source),
    }),
  });

  const openCalendar = (url, provider) => {
    window.open(url, "_blank", "noopener");
    track(EVENTS.CALENDAR_LINK_OPENED, { provider, campaign_id: c.id });
  };
  const saveIcs = () => {
    download(`${c.code || c.id}.ics`, toIcs([c], describe), "text/calendar");
    track(EVENTS.CALENDAR_FILE_DOWNLOADED, { campaign_id: c.id, scope: "campaign" });
    onToast(t("SHCC_ICS_DONE"));
  };
  const saveBoundaries = () => {
    const head = [
      t("SHCC_CSV_CAMPAIGN"),
      t("SHCC_CSV_CODE"),
      t("SHCC_FILTER_COUNTRY"),
      t("SHCC_CSV_BOUNDARY"),
      t("SHCC_DISEASE"),
      t("SHCC_FILTER_ORGANISATIONS"),
      t("SHCC_FILTER_SOURCES"),
      t("SHCC_CSV_START"),
      t("SHCC_CSV_END"),
    ];
    const rows = areas.map((a) => [title, c.code, c.countryKey ? country : "", a, disease(c.disease), organisation(c), source(c.source), isoOf(sp.s), isoOf(sp.e)]);
    download(`${String(c.code || c.id).replace(/[^\w-]+/g, "-")}-boundaries.csv`, boundariesCsv(head, rows), "text/csv;charset=utf-8");
    onToast(n(areas.length, "SHCC_BOUNDARIES_DONE"));
  };

  // Follow = emails about campaigns in this campaign's country (else its first area). The service confirms by email first.
  const followArea = c.countryKey ? country : areas[0] || "";
  const submitFollow = async (e) => {
    e.preventDefault();
    const address = email.trim();
    if (!EMAIL.test(address)) {
      setError(t("SHCC_FOLLOW_EMAIL_INVALID"));
      return;
    }
    setError("");
    setFollow("saving");
    try {
      const res = await calendarApi.subscribeToArea(address, followArea);
      setFollow("on");
      track(EVENTS.SUBSCRIPTION_CREATED, { scope: "area" });
      onToast(t(res?.emailSwitchedOff ? "SHCC_FOLLOW_EMAIL_OFF" : "SHCC_FOLLOW_DONE", { place: followArea }));
    } catch (err) {
      setFollow("form");
      setError(t(err?.status === 404 ? "SHCC_FOLLOW_AREA_UNKNOWN" : "SHCC_FOLLOW_FAILED", { place: followArea }));
    }
  };

  // "Add to calendar" choices, for DIGIT's action-button menu.
  const calendarOptions = [
    { code: "google", name: t("SHCC_GOOGLE_CALENDAR") },
    { code: "outlook", name: t("SHCC_OUTLOOK") },
    { code: "ics", name: t(multi ? "SHCC_ICS_ALL_ROUNDS" : "SHCC_ICS_FILE") },
  ];
  const addToCalendar = ({ code }) => {
    if (code === "google") openCalendar(googleCalendarUrl(c, nextIdx, describe(c, nextIdx)), "google");
    else if (code === "outlook") openCalendar(outlookCalendarUrl(c, nextIdx, describe(c, nextIdx)), "outlook");
    else saveIcs();
  };

  const rowState = (s, e) => (e < today ? "completed" : s <= today ? "inprogress" : "upcoming");
  const whenText = (s, e) => (e < today ? t("SHCC_TONE_DONE") : s <= today ? t("SHCC_STATUS_ONGOING") : n(s - today, "SHCC_IN_N_DAYS_CAP"));

  const boundaries = areasLoading ? (
    t("SHCC_LOADING")
  ) : areas.length ? (
    <Button
      className="hcal-dx-dl"
      variation="link"
      size="medium"
      icon="FileDownload"
      isSuffix
      label={n(areas.length, "SHCC_VIEW_ALL_BOUNDARIES")}
      onClick={saveBoundaries}
    />
  ) : c.areaCount ? (
    n(c.areaCount, "SHCC_N_AREAS")
  ) : (
    t("SHCC_NO_BOUNDARIES")
  );
  // Rows of "About this campaign", as DIGIT SummaryCard field pairs; a row that is more than text is drawn by renderCustomContent.
  const custom = (node) => ({ type: "custom", value: node, renderCustomContent: (v) => v });
  const about = [
    c.name && c.name !== title && { label: t("SHCC_CAMPAIGN_NAME"), value: c.name },
    {
      label: t("SHCC_RUN_BY"),
      ...custom(
        <span className="hcal-dx-run">
          <OrgBadge name={c.organisation} size="sm" />
          {organisation(c)}
        </span>
      ),
    },
    { label: t("SHCC_DATES"), value: fmtRange(sp.s, sp.e, locale) },
    { label: t("SHCC_COUNTRY"), value: country },
    { label: t("SHCC_BOUNDARIES"), ...custom(<span className="hcal-dx-bnd">{boundaries}</span>) },
    {
      label: t("SHCC_FILTER_SOURCES"),
      ...custom(
        <span className="hcal-dx-src">
          <SourceTag source={c.source} />
          {link && (
            <a className="hcal-link" href={link} target="_blank" rel="noopener noreferrer">
              {t("SHCC_OPEN_IN", { source: sourceShort(c.source) })} <Ico name="external" size={14} />
            </a>
          )}
        </span>
      ),
    },
  ]
    .filter(Boolean)
    .map((pair) => ({ inline: true, ...pair }));

  return (
    <aside
      className="hcal-details"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hcal-details-title"
      style={{ "--c": d.colour, "--t": d.tint }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && follow === "form") {
          e.stopPropagation();
          setFollow("idle");
        }
      }}
    >
      <div className="hcal-details-head">
        <span className="hcal-details-kicker">
          <DiseaseIcon k={c.disease} size={16} /> {disease(c.disease)}
        </span>
        <Button ref={closeRef} className="hcal-icon" variation="teritiary" size="medium" icon="Close" label="" ariaLabel={t("SHCC_CLOSE")} onClick={onClose} />
      </div>

      <div className="hcal-details-body">
        <div className="hcal-dx-top">
          <h2 id="hcal-details-title">{title}</h2>
          <div className="hcal-dt-tags">
            <StatusTag status={status} />
            {multi && <span className="hcal-dx-count">{n(c.rounds.length, "SHCC_N_ROUNDS")}</span>}
          </div>

          <div className="hcal-dt-actions">
            {follow === "on" ? (
              <Button variation="secondary" size="medium" icon="Check" label={t("SHCC_FOLLOW_CHECK_EMAIL")} isDisabled onClick={() => {}} />
            ) : (
              followArea && (
                <Button
                  variation="secondary"
                  size="medium"
                  icon="NotificationsNone"
                  label={t("SHCC_FOLLOW")}
                  onClick={() => setFollow(follow === "idle" ? "form" : "idle")}
                />
              )
            )}
            <Button
              type="actionButton"
              variation="secondary"
              size="medium"
              icon="CalendarToday"
              label={t("SHCC_ADD_TO_CALENDAR")}
              options={calendarOptions}
              optionsKey="name"
              onOptionSelect={addToCalendar}
            />
          </div>
          {multi && (
            <p className="hcal-menu-note">
              {t("SHCC_ADD_ONE_ROUND_NOTE", { n: nextIdx + 1, dates: fmtRange(c.rounds[nextIdx].s, c.rounds[nextIdx].e, locale) })}
            </p>
          )}

          {(follow === "form" || follow === "saving") && (
            <form id="hcal-follow" className="hcal-follow" onSubmit={submitFollow} noValidate>
              <TextInput
                id="hcal-follow-email"
                name="hcal-follow-email"
                type="email"
                showLabel
                label={t("SHCC_FOLLOW_EMAIL")}
                inputRef={emailRef}
                value={email}
                placeholder={t("SHCC_FOLLOW_EMAIL_PLACEHOLDER")}
                error={error || undefined}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error) setError("");
                }}
              />
              <p className="hcal-follow-help">{t("SHCC_FOLLOW_HELP", { place: followArea })}</p>
              {error && (
                <p id="hcal-follow-err" className="hcal-follow-err" role="alert">
                  {error}
                </p>
              )}
              <div className="hcal-follow-row">
                <Button submit variation="primary" size="medium" label={t("SHCC_FOLLOW")} isDisabled={follow === "saving"} onClick={() => {}} />
                <Button
                  variation="teritiary"
                  size="medium"
                  label={t("SHCC_CANCEL")}
                  onClick={() => {
                    setFollow("idle");
                    setError("");
                  }}
                />
              </div>
            </form>
          )}
        </div>

        <OverlapList overlaps={c.overlaps} canOpen={canOpen} onOpen={onOpen} />

        <section className="hcal-dx-sec" aria-labelledby="hcal-about-h">
          <h3 id="hcal-about-h">{t("SHCC_ABOUT_CAMPAIGN")}</h3>
          <SummaryCard className="hcal-dx-rows" type="secondary" layout={1} withDivider sections={[{ fieldPairs: about }]} />
        </section>

        {/* Only when there is something to show: what the campaign team told the calendar. */}
        {c.reported?.length > 0 && (
          <section className="hcal-dx-sec hcal-inside" aria-labelledby="hcal-inside-h">
            <div className="hcal-inside-head">
              <h3 id="hcal-inside-h">{t("SHCC_INSIDE_TITLE")}</h3>
              <span className="hcal-inside-from">{t("SHCC_INSIDE_FROM_TEAM")}</span>
            </div>
            {/* DIGIT Timeline steps in date order (TimelineMolecule would put the future first). */}
            <div className="hcal-reported" role="list">
              {c.reported.map((a, i) => (
                <div role="listitem" key={i} className={rowState(a.s, a.e)}>
                  <Timeline
                    label={a.what}
                    variant={rowState(a.s, a.e)}
                    subElements={[fmtRange(a.s, a.e, locale), whenText(a.s, a.e)]}
                    showConnector={i < c.reported.length - 1}
                    isLastStep={i === c.reported.length - 1}
                  />
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </aside>
  );
};

export default DetailsPanel;
