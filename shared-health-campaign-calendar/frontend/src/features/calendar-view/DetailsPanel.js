import { useEffect, useRef, useState } from "react";
import { getConfig } from "../../config/appConfig";
import { calendarApi } from "../../services/calendarApi";
import { track, EVENTS } from "../../telemetry";
import { fmtRange } from "./dates";
import { DiseaseIcon, Ico } from "./icons";
import { diseaseOf, download, googleCalendarUrl, outlookCalendarUrl, span, statusOf, toIcs } from "./model";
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

/** Side panel with everything about one campaign. Esc or the close button closes it. */
const DetailsPanel = ({ c, today, countryName, closeRef, onClose, onToast }) => {
  const { t, n, locale, organisation, disease, sourceShort } = useCalendarText();
  const { areas, isLoading: areasLoading } = useCampaignAreas(c);
  const d = diseaseOf(c.disease);
  const sp = span(c);
  const status = statusOf(c, today);
  const multi = c.rounds.length > 1;
  const nextIdx = Math.max(0, c.rounds.findIndex((r) => r.e >= today));
  const link = openLink(c);

  const [calOpen, setCalOpen] = useState(false);
  const [follow, setFollow] = useState("idle"); // idle | form | saving | on
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const calWrap = useRef(null);
  const emailRef = useRef(null);

  useEffect(() => {
    if (!calOpen) return undefined;
    const off = (e) => {
      if (!calWrap.current?.contains(e.target)) setCalOpen(false);
    };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [calOpen]);
  useEffect(() => {
    if (follow === "form") emailRef.current?.focus();
  }, [follow]);

  const place = [areas.join(", "), countryName(c.countryKey)].filter(Boolean).join(", ");
  const describe = (campaign, i) => ({
    title: campaign.rounds.length > 1 ? t("SHCC_EVENT_TITLE_ROUND", { name: campaign.name, n: i + 1 }) : campaign.name,
    place,
    body: t("SHCC_EVENT_BODY", {
      what: campaign.intervention || disease(campaign.disease),
      organisation: organisation(campaign),
      source: sourceShort(campaign.source),
    }),
  });

  const openCalendar = (url, provider) => {
    window.open(url, "_blank", "noopener");
    setCalOpen(false);
    track(EVENTS.CALENDAR_LINK_OPENED, { provider, campaign_id: c.id });
  };
  const saveIcs = () => {
    download(`${c.code || c.id}.ics`, toIcs([c], describe), "text/calendar");
    setCalOpen(false);
    track(EVENTS.CALENDAR_FILE_DOWNLOADED, { campaign_id: c.id, scope: "campaign" });
    onToast(t("SHCC_ICS_DONE"));
  };

  // Follow = emails about campaigns in this campaign's country. The service sends a confirmation link first.
  const followArea = countryName(c.countryKey);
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

  const rowState = (s, e) => (e < today ? "is-done" : s <= today ? "is-live" : "");
  const whenText = (s, e) => (e < today ? t("SHCC_TONE_DONE") : s <= today ? t("SHCC_TONE_RUNNING_NOW") : n(s - today, "SHCC_IN_N_DAYS_CAP"));

  return (
    <aside
      className="hcal-details"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hcal-details-title"
      style={{ "--c": d.colour, "--t": d.tint }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && (calOpen || follow === "form")) {
          e.stopPropagation();
          setCalOpen(false);
          if (follow === "form") setFollow("idle");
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
        <div className="hcal-dt-card">
          <div className="hcal-dt-top">
            <div className="hcal-dt-title">
              <h2 id="hcal-details-title">{c.name}</h2>
              <p className="hcal-dt-sub">{[c.intervention, organisation(c)].filter(Boolean).join(" · ")}</p>
            </div>
            <div className="hcal-dt-tags">
              <StatusTag status={status} />
              <SourceTag source={c.source} prefix />
            </div>
          </div>

          <div className="hcal-dt-actions">
            {follow === "on" ? (
              <button type="button" className="hcal-act is-on" aria-pressed="true" disabled>
                <Ico name="check" size={16} /> {t("SHCC_FOLLOW_CHECK_EMAIL")}
              </button>
            ) : (
              <button
                type="button"
                className="hcal-act"
                aria-expanded={follow === "form" || follow === "saving"}
                aria-controls="hcal-follow"
                onClick={() => setFollow(follow === "idle" ? "form" : "idle")}
              >
                <Ico name="bell" size={16} /> {t("SHCC_FOLLOW")}
              </button>
            )}
            <div className="hcal-menu-wrap" ref={calWrap}>
              <button type="button" className="hcal-act" aria-haspopup="menu" aria-expanded={calOpen} onClick={() => setCalOpen(!calOpen)}>
                <Ico name="calendar" size={16} /> {t("SHCC_ADD_TO_CALENDAR")}
              </button>
              {calOpen && (
                <div className="hcal-menu hcal-cal-menu" role="menu" aria-label={t("SHCC_ADD_TO_CALENDAR")}>
                  {multi && (
                    <p className="hcal-menu-note">
                      {t("SHCC_ADD_ONE_ROUND_NOTE", { n: nextIdx + 1, dates: fmtRange(c.rounds[nextIdx].s, c.rounds[nextIdx].e, locale) })}
                    </p>
                  )}
                  <button role="menuitem" type="button" onClick={() => openCalendar(googleCalendarUrl(c, nextIdx, describe(c, nextIdx)), "google")}>
                    <span className="hcal-cal-ic hcal-cal-ic--g" aria-hidden="true">
                      G
                    </span>
                    {t("SHCC_GOOGLE_CALENDAR")} <Ico name="external" size={14} className="hcal-menu-ext" />
                  </button>
                  <button role="menuitem" type="button" onClick={() => openCalendar(outlookCalendarUrl(c, nextIdx, describe(c, nextIdx)), "outlook")}>
                    <span className="hcal-cal-ic hcal-cal-ic--o" aria-hidden="true">
                      O
                    </span>
                    {t("SHCC_OUTLOOK")} <Ico name="external" size={14} className="hcal-menu-ext" />
                  </button>
                  <button role="menuitem" type="button" onClick={saveIcs}>
                    <Ico name="download" size={16} /> {t(multi ? "SHCC_ICS_ALL_ROUNDS" : "SHCC_ICS_FILE")}
                  </button>
                </div>
              )}
            </div>
            {link && (
              <a className="hcal-act" href={link} target="_blank" rel="noopener noreferrer">
                <Ico name="external" size={16} /> {t("SHCC_OPEN_IN", { source: sourceShort(c.source) })}
              </a>
            )}
          </div>

          {(follow === "form" || follow === "saving") && (
            <form id="hcal-follow" className="hcal-follow" onSubmit={submitFollow} noValidate>
              <label htmlFor="hcal-follow-email">{t("SHCC_FOLLOW_EMAIL")}</label>
              <p className="hcal-follow-help">{t("SHCC_FOLLOW_HELP", { place: followArea })}</p>
              <div className="hcal-follow-row">
                <input
                  ref={emailRef}
                  id="hcal-follow-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  placeholder={t("SHCC_FOLLOW_EMAIL_PLACEHOLDER")}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? "hcal-follow-err" : undefined}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error) setError("");
                  }}
                />
                <button type="submit" className="hcal-btn hcal-btn--primary" disabled={follow === "saving"}>
                  {t("SHCC_FOLLOW")}
                </button>
                <button
                  type="button"
                  className="hcal-btn hcal-btn--ghost"
                  onClick={() => {
                    setFollow("idle");
                    setError("");
                  }}
                >
                  {t("SHCC_CANCEL")}
                </button>
              </div>
              {error && (
                <p id="hcal-follow-err" className="hcal-follow-err" role="alert">
                  {error}
                </p>
              )}
            </form>
          )}

          <dl className="hcal-dt-facts">
            <div>
              <dt>{t("SHCC_DATES")}</dt>
              <dd>{fmtRange(sp.s, sp.e, locale)}</dd>
            </div>
            <div>
              <dt>{t("SHCC_AREAS")}</dt>
              <dd>
                {countryName(c.countryKey)}
                {areas.length > 0 && `: ${areas.join(", ")}`}
                {areasLoading && ` · ${t("SHCC_LOADING")}`}
                {!areasLoading && !areas.length && c.areaCount ? ` · ${n(c.areaCount, "SHCC_N_AREAS")}` : ""}
              </dd>
            </div>
          </dl>
        </div>

        <div className="hcal-dt-run">
          <OrgBadge name={c.organisation} size="md" />
          <div>
            <span>{t("SHCC_RUN_BY")}</span>
            <strong>{organisation(c)}</strong>
          </div>
        </div>

        <section className="hcal-inside" aria-labelledby="hcal-inside-h">
          <div className="hcal-inside-head">
            <h3 id="hcal-inside-h">{t("SHCC_INSIDE_TITLE")}</h3>
            <span className="hcal-inside-from">
              {c.source === "paper" ? t("SHCC_INSIDE_FROM_TEAM") : t("SHCC_INSIDE_FROM", { source: sourceShort(c.source) })}
            </span>
          </div>

          {c.source === "paper" && c.reported?.length ? (
            <ol className="hcal-reported">
              {c.reported.map((a, i) => (
                <li key={i} className={rowState(a.s, a.e)}>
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
          ) : (
            <ol className="hcal-rounds">
              {c.rounds.map((r, i) => (
                <li key={i} className={rowState(r.s, r.e)}>
                  <span className="hcal-rounds-dot" aria-hidden="true" />
                  <span>{multi ? t(c.source === "hcm" ? "SHCC_CYCLE_N" : "SHCC_ROUND_N", { n: i + 1 }) : t("SHCC_CAMPAIGN")}</span>
                  <span>{fmtRange(r.s, r.e, locale)}</span>
                  <span className="hcal-muted">{whenText(r.s, r.e)}</span>
                </li>
              ))}
            </ol>
          )}
          {c.source === "paper" && !c.reported?.length && (
            <p className="hcal-inside-note">
              <Ico name="info" size={18} /> {t("SHCC_INSIDE_NOT_TOLD")}
            </p>
          )}
          {c.source !== "paper" && (
            <p className="hcal-inside-note">
              <Ico name="info" size={18} /> {t("SHCC_INSIDE_DATES_ONLY", { source: sourceShort(c.source) })}
            </p>
          )}
        </section>
      </div>
    </aside>
  );
};

export default DetailsPanel;
