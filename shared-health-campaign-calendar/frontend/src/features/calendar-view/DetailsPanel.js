import { useEffect, useRef, useState } from "react";
import { Button, ErrorMessage, TextInput } from "@egovernments/digit-ui-components";
import useFit, { wrapped } from "../../components/useFit";
import { getConfig } from "../../config/appConfig";
import { calendarApi } from "../../services/calendarApi";
import { track, EVENTS } from "../../telemetry";
import { fmtRange, isoOf } from "./dates";
import { isFollowing, rememberFollowing } from "./following";
import { DiseaseIcon, Ico } from "./icons";
import { boundariesCsv, diseaseOf, download, googleCalendarUrl, outlookCalendarUrl, span, statusOf, titleOf, toIcs } from "./model";
import OverlapList from "./OverlapList";
import { OrgBadge, StatusTag } from "./parts";
import { useCalendarText } from "./text";
import { placePath, placesOf } from "./places";
import { useCampaignAreas } from "./useCalendarData";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Where "Open in …" goes: for HCM campaigns, HCM Console's home exactly as configured (HCM_CONSOLE_URL; the person
 * signs in and finds the campaign there), else the plan link the owner gave.
 */
export const openLink = (c) => {
  if (c.source === "hcm") return getConfig("HCM_CONSOLE_URL") || null;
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

  // Follow = emails about campaigns in this campaign's country (else its first area). The service confirms by email first.
  const followArea = c.countryKey ? country : areas[0] || "";
  // The service knows a country by its key. The name on screen can be another one: "Dem. Rep. Congo" on the map.
  const followKey = c.countryKey || followArea;
  const [follow, setFollow] = useState(() => (isFollowing(followArea) ? "on" : "idle")); // idle | form | saving | on
  // Follow and Add to my calendar side by side, as in the prototype: medium, or DIGIT's small size where the
  // medium buttons would wrap onto two lines (a phone, a long language).
  const actions = useRef(null);
  const actionSize = ["medium", "small"][useFit(actions, 2, wrapped, `${locale}|${follow === "on"}`)];
  const [allPlaces, setAllPlaces] = useState(false); // every boundary of the campaign, listed
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  // The area can arrive later (a campaign without a country follows its first boundary, loaded on opening).
  useEffect(() => {
    if (isFollowing(followArea)) setFollow("on");
  }, [followArea]);

  useEffect(() => {
    if (follow === "form") document.getElementById("hcal-follow-email")?.focus();
  }, [follow]);

  const places = placesOf(areas);
  const place = [...places.groups.flatMap((g) => [...g.names, g.parent]), c.countryKey ? country : ""].filter(Boolean).join(", ");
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
    const rows = areas.map((a) => [title, c.code, c.countryKey ? country : "", placePath(a), disease(c.disease), organisation(c), source(c.source), isoOf(sp.s), isoOf(sp.e)]);
    download(`${String(c.code || c.id).replace(/[^\w-]+/g, "-")}-boundaries.csv`, boundariesCsv(head, rows), "text/csv;charset=utf-8");
    onToast(t("SHCC_BOUNDARIES_DONE"));
  };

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
      const res = await calendarApi.subscribeToArea(address, followKey);
      setFollow("on");
      rememberFollowing(followArea, true);
      track(EVENTS.SUBSCRIPTION_CREATED, { scope: "area" });
      if (res?.emailSwitchedOff) onToast(t("SHCC_FOLLOW_EMAIL_OFF", { place: followArea }), "warning");
      else onToast(t("SHCC_FOLLOW_DONE", { place: followArea }));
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

  // The "What happens" section: what the team reported; else HCM's dates with a note, or a note for non-digital ones.
  const inside = c.reported?.length ? "reported" : c.source === "hcm" ? "hcm" : c.source === "paper" ? "untold" : null;
  const rowState = (s, e) => (e < today ? "is-done" : s <= today ? "is-live" : "");
  const whenText = (s, e) => (e < today ? t("SHCC_STATUS_COMPLETED") : s <= today ? t("SHCC_STATUS_ONGOING") : n(s - today, "SHCC_IN_N_DAYS_CAP"));

  const boundaries = areasLoading ? (
    t("SHCC_LOADING")
  ) : areas.length ? (
    <>
      {places.groups.length > 0 && (
        <ul className="hcal-dx-places">
          {places.groups.map((g) => (
            <li key={g.parent}>
              {g.parent && <span>{g.parent}: </span>}
              {g.names.join(", ")}
            </li>
          ))}
          {places.more > 0 && <li>{t("SHCC_PLUS_MORE", { count: places.more })}</li>}
        </ul>
      )}
      <Button
        variation="link"
        size="medium"
        icon={allPlaces ? "ExpandLess" : "ExpandMore"}
        isSuffix
        label={t(allPlaces ? "SHCC_HIDE_ALL_BOUNDARIES" : "SHCC_VIEW_ALL_BOUNDARIES")}
        aria-expanded={allPlaces}
        onClick={() => setAllPlaces(!allPlaces)}
      />
      {allPlaces && (
        <div className="hcal-dx-all">
          <ul aria-label={t("SHCC_BOUNDARIES")} tabIndex={0}>
            {areas.map((a, i) => (
              <li key={`${a.key || a.code || ""}-${i}`}>{placePath(a)}</li>
            ))}
          </ul>
          <Button variation="link" size="medium" icon="FileDownload" isSuffix label={t("SHCC_DOWNLOAD_BOUNDARIES")} onClick={saveBoundaries} />
        </div>
      )}
    </>
  ) : c.areaCount ? (
    n(c.areaCount, "SHCC_N_AREAS")
  ) : (
    t("SHCC_NO_BOUNDARIES")
  );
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
        <button ref={closeRef} type="button" className="hcal-icon" onClick={onClose} aria-label={t("SHCC_CLOSE")}>
          <Ico name="close" />
        </button>
      </div>

      <div className="hcal-details-body">
        <div className="hcal-dx-top">
          <h2 id="hcal-details-title">{title}</h2>
          {c.name && c.name !== title && <p className="hcal-dx-name">{c.name}</p>}
          <div className="hcal-dt-tags">
            <StatusTag status={status} />
            {multi && <span className="hcal-dx-count">{n(c.rounds.length, "SHCC_N_ROUNDS")}</span>}
          </div>

          <div className="hcal-dt-actions" ref={actions}>
            {follow === "on" ? (
              // "Following" is what this browser remembers. The service stops emails only from the Unsubscribe link
              // it sent, so pressing it again forgets the follow here and says how to stop the emails.
              <Button
                variation="secondary"
                size={actionSize}
                icon="Check"
                label={t("SHCC_FOLLOWING")}
                onClick={() => {
                  rememberFollowing(followArea, false);
                  setFollow("idle");
                  onToast(t("SHCC_FOLLOW_STOPPED", { place: followArea }), "info");
                }}
              />
            ) : (
              followArea && (
                <Button
                  variation="secondary"
                  size={actionSize}
                  icon="NotificationsNone"
                  label={t("SHCC_FOLLOW")}
                  onClick={() => setFollow(follow === "idle" ? "form" : "idle")}
                />
              )
            )}
            {/* Nothing to put in a calendar once the campaign is over.
                showBottom: DIGIT's action-button menu opens upward unless told to open below. */}
            {status !== "completed" && (
              <Button
                type="actionButton"
                variation="secondary"
                size={actionSize}
                icon="CalendarToday"
                label={t("SHCC_ADD_TO_CALENDAR")}
                options={calendarOptions}
                optionsKey="name"
                onOptionSelect={addToCalendar}
                showBottom
              />
            )}
          </div>
          {multi && status !== "completed" && (
            <p className="hcal-menu-note">
              {t("SHCC_ADD_ONE_ROUND_NOTE", { n: nextIdx + 1, dates: fmtRange(c.rounds[nextIdx].s, c.rounds[nextIdx].e, locale) })}
            </p>
          )}

          {(follow === "form" || follow === "saving") && (
            <form id="hcal-follow" className="hcal-follow" onSubmit={submitFollow} noValidate>
              <label htmlFor="hcal-follow-email">{t("SHCC_FOLLOW_EMAIL")}</label>
              <p className="hcal-follow-help">{t("SHCC_FOLLOW_HELP", { place: followArea })}</p>
              <div className="hcal-follow-row">
                <div className="hcal-follow-input">
                  <TextInput
                    id="hcal-follow-email"
                    name="email"
                    type="text"
                    inputMode="email"
                    autoComplete="email"
                    value={email}
                    placeholder={t("SHCC_FOLLOW_EMAIL_PLACEHOLDER")}
                    error={error || undefined}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (error) setError("");
                    }}
                  />
                </div>
                <Button submit variation="primary" size="medium" label={t("SHCC_FOLLOW")} isDisabled={follow === "saving"} onClick={() => {}} />
                <Button
                  variation="secondary"
                  size="medium"
                  label={t("SHCC_CANCEL")}
                  onClick={() => {
                    setFollow("idle");
                    setError("");
                  }}
                />
              </div>
              {error && (
                <div id="hcal-follow-err" className="hcal-follow-err">
                  <ErrorMessage message={error} showIcon />
                </div>
              )}
            </form>
          )}
        </div>

        <OverlapList overlaps={c.overlaps} canOpen={canOpen} onOpen={onOpen} />

        <section className="hcal-dx-sec" aria-labelledby="hcal-about-h">
          <h3 id="hcal-about-h">{t("SHCC_ABOUT_CAMPAIGN")}</h3>
          <dl className="hcal-dx-rows">
            <div>
              <dt>{t("SHCC_RUN_BY")}</dt>
              <dd className="hcal-dx-run">
                <OrgBadge campaign={c} size="sm" />
                {organisation(c)}
              </dd>
            </div>
            <div>
              <dt>{t("SHCC_DATES")}</dt>
              <dd>{fmtRange(sp.s, sp.e, locale)}</dd>
            </div>
            <div>
              <dt>{t("SHCC_BOUNDARIES")}</dt>
              <dd>{boundaries}</dd>
            </div>
          </dl>
          {link && (
            <p className="hcal-dx-src">
              <a className="hcal-link" href={link} target="_blank" rel="noopener noreferrer">
                {t("SHCC_OPEN_IN", { source: sourceShort(c.source) })} <Ico name="external" size={14} />
              </a>
            </p>
          )}
        </section>

        {/* What happens during the campaign (prototype): the steps the campaign team told the calendar; else, for
            HCM Console and non-digital campaigns, what the calendar knows and what it does not. */}
        {inside && (
          <section className="hcal-dx-sec hcal-inside" aria-labelledby="hcal-inside-h">
            <div className="hcal-inside-head">
              <h3 id="hcal-inside-h">{t("SHCC_INSIDE_TITLE")}</h3>
              <span className="hcal-inside-from">
                {inside === "hcm" ? t("SHCC_INSIDE_FROM_SOURCE", { source: t("SHCC_HCM_CONSOLE") }) : t("SHCC_INSIDE_FROM_TEAM")}
              </span>
            </div>
            {inside === "hcm" && (
              <>
                <ol className="hcal-rounds">
                  {c.rounds.map((r, i) => (
                    <li key={i} className={rowState(r.s, r.e) || undefined}>
                      <span className="hcal-rounds-dot" aria-hidden="true" />
                      <span>{multi ? t("SHCC_CYCLE_N", { n: i + 1 }) : t("SHCC_INSIDE_CAMPAIGN")}</span>
                      <span>{fmtRange(r.s, r.e, locale)}</span>
                      <span className="hcal-when">{whenText(r.s, r.e)}</span>
                    </li>
                  ))}
                </ol>
                <p className="hcal-inside-note">
                  <Ico name="info" size={18} /> {t("SHCC_INSIDE_ONLY_DATES", { source: t("SHCC_HCM_CONSOLE") })}
                </p>
              </>
            )}
            {inside === "untold" && (
              <p className="hcal-inside-note">
                <Ico name="info" size={18} /> {t("SHCC_INSIDE_NOT_TOLD")}
              </p>
            )}
            {inside === "reported" && (
              <ol className="hcal-reported">
                {c.reported.map((a, i) => (
                  <li key={i} className={rowState(a.s, a.e) || undefined}>
                    <span className="hcal-rounds-dot" aria-hidden="true" />
                    <div>
                      <strong>{a.what}</strong>
                      <span>
                        {fmtRange(a.s, a.e, locale)} · {whenText(a.s, a.e)}
                      </span>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}
      </div>
    </aside>
  );
};

export default DetailsPanel;
