/**
 * The campaigns the partner put on the calendar (design prototype "My Campaigns"): as cards (the default) or
 * as a list. A campaign opens on the calendar with its details; it can also be deleted, changed (a reason first, then
 * the form) or opened in the Change Log.
 * Campaigns come from search with mine: true; changes go to the calendar service with the partner's token.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useOutletContext } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { AssistantPlace } from "../../components/Assistant";
import { useTranslation } from "react-i18next";
import { AlertCard, Button, Loader, Toast, Toggle } from "@egovernments/digit-ui-components";
import { getConfig } from "../../config/appConfig";
import { campaignPath, changesPath, countryPath, ROUTES } from "../../config/routes";
import { calendarApi } from "../../services/calendarApi";
import { fmtRange, toLocale } from "../calendar-view/dates";
import { diseaseOf, sourceOf, span, statusOf, STATUS_LABEL } from "../calendar-view/model";
import { masterData } from "../../config/masterData";
import { useCampaigns, useCountries } from "../calendar-view/useCalendarData";
import { useToday } from "../calendar-view/useToday";
import { clearDraft } from "./draftStore";
import EditDialog from "./EditDialog";
import { logoOf } from "./addIcons";
import { PencilIcon } from "./myIcons";
import ReasonDialog from "./ReasonDialog";
import { authed } from "./session";
import { MINE_KEY, useConsoleText, useMyCampaigns } from "./useConsole";
import "./my.css";

/** How each platform is marked (design prototype PlatformMark): its logo, else letters on its colour; a pencil for "added manually". */
const MARKS = {
  hcm: ["H", "#A33E0B", "#FBEEE8"],
  dhis2: ["D2", "#234F72", "#E6EEF5"],
  commcare: ["CC", "#175C39", "#E4F2EA"],
  reveal: ["R", "#563889", "#EFE9F7"],
  spreadsheet: ["XLS", "#1D6B40", "#E4F2EA"],
  other: ["+", "#505A5F", "#EEF0F1"],
};
const manual = (c) => c.source === "paper";

export const PlatformMark = ({ c, size = 24 }) => {
  const [mark, colour, tint] = MARKS[c.source] || MARKS.other;
  // The platform's own logo where the calendar has one (design prototype: real logos in the list and the cards).
  const logo = manual(c) ? null : logoOf(c.source);
  if (logo)
    return (
      <span className="my-mark is-logo" style={{ height: size * 0.75 }} aria-hidden="true">
        <img src={logo} alt="" />
      </span>
    );
  return (
    <span className="my-mark" style={{ width: size, height: size, background: manual(c) ? "#EEF0F1" : tint, color: manual(c) ? "#505A5F" : colour, fontSize: size * 0.36 }} aria-hidden="true">
      {manual(c) ? <PencilIcon size={size * 0.5} /> : mark}
    </span>
  );
};

/** A campaign on the calendar: its country's calendar (every country's when it has none), with its details open. */
const onCalendar = (c) =>
  c.countryKey ? { to: countryPath(c.countryKey), state: { openId: c.id } } : { to: campaignPath(c.id) };

const Pill = ({ status, t }) => (
  <span className={`my-pill is-${status}`}>
    {status === "ongoing" && <i aria-hidden="true" />}
    {t(STATUS_LABEL[status])}
  </span>
);

/**
 * Where a campaign from another system is changed: HCM Console's home exactly as configured (HCM_CONSOLE_URL).
 * The calendar service changes HCM campaigns only through HCM Console. Other platforms (DHIS2 and the rest) have
 * no address the calendar knows, and the partner's own copies of them are changed here.
 */
export const editElsewhere = (c) => (c.source === "hcm" ? getConfig("HCM_CONSOLE_URL") || null : null);

/** Studio row actions: Delete on the left; Change Log and Edit on the right, or "Edit in HCM Console" for its campaigns. */
const RowActions = ({ c, t, onAsk, onLog }) => {
  const link = editElsewhere(c);
  const platform = t(sourceOf(c.source).label);
  return (
    <span className="dl-acts">
      {!link && (
        <Button
          variation="link"
          size="small"
          icon="Delete"
          label={t("SHCC_MY_DELETE")}
          ariaLabel={t("SHCC_MY_DELETE_FOR", { name: c.name })}
          onClick={(e) => onAsk("delete", c, e.currentTarget)}
        />
      )}
      <span className="dl-right">
        {link ? (
          <Button
            variation="secondary"
            size="small"
            icon="OpenInNew"
            label={t("SHCC_MY_EDIT_IN", { platform })}
            ariaLabel={t("SHCC_MY_EDIT_IN_FOR", { name: c.name, platform })}
            onClick={() => window.open(link, "_blank", "noopener")}
          />
        ) : (
          <>
            <Button variation="secondary" size="small" icon="History" label={t("SHCC_MY_CHANGE_LOG")} ariaLabel={t("SHCC_MY_CHANGE_LOG_FOR", { name: c.name })} onClick={() => onLog(c)} />
            <Button
              variation="secondary"
              size="small"
              icon="Edit"
              label={t("SHCC_MY_EDIT")}
              ariaLabel={t("SHCC_MY_EDIT_FOR", { name: c.name })}
              onClick={(e) => onAsk("edit", c, e.currentTarget)}
            />
          </>
        )}
      </span>
    </span>
  );
};

const MyCampaignsPage = () => {
  const { t, n } = useConsoleText();
  const { i18n } = useTranslation();
  const locale = toLocale(i18n?.language);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const h1 = useRef(null);
  const opener = useRef(null);
  const today = useToday();
  const { mine, isLoading, isError, refetch } = useMyCampaigns();
  const { profile } = useOutletContext() || {};
  const { campaigns } = useCampaigns();
  const { resolve } = useCountries(campaigns);
  // Kalenda answers about the country chosen at first sign-in, when there is one.
  const myCountry = masterData.Countries.find((c) => c.code === profile?.country);
  const countryName = (key) => (key ? resolve(key).name : t("SHCC_MY_NO_COUNTRY"));
  const [layout, setLayout] = useState("cards");
  const [added, setAdded] = useState(location.state?.added || "");
  // The campaign just added, to open it on the calendar.
  const addedId = location.state?.addedId || "";
  const [ask, setAsk] = useState(null); // { mode: "edit" | "delete", c }
  const [edit, setEdit] = useState(null); // { c, reason }
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const [toast, setToast] = useState("");
  // DIGIT's Toast hides itself; it restarts its timer when onClose changes, so it gets one stable function.
  const hideToast = useCallback(() => setToast(""), []);

  useEffect(() => {
    document.title = `${t("SHCC_MY_TITLE")} · ${t("SHCC_APP_TITLE")}`;
    h1.current?.focus();
  }, [t]);

  const addCampaign = () => {
    clearDraft(); // always an empty form
    navigate(ROUTES.MY_ADD);
  };
  const onAsk = (mode, c, el) => {
    opener.current = el;
    setFailed("");
    setAsk({ mode, c });
  };
  const backToOpener = () => requestAnimationFrame(() => opener.current?.focus?.());
  const refresh = async (id) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: MINE_KEY }),
      queryClient.invalidateQueries({ queryKey: ["calendar-campaigns"] }),
      queryClient.invalidateQueries({ queryKey: ["calendar-overlaps"] }),
      queryClient.invalidateQueries({ queryKey: ["calendar-campaign", id] }),
      queryClient.invalidateQueries({ queryKey: ["campaign-history", id] }),
      queryClient.invalidateQueries({ queryKey: ["campaign-detail", id] }),
      queryClient.invalidateQueries({ queryKey: ["my-deleted"] }),
    ]);
  };

  const remove = async (c, reason) => {
    setBusy(true);
    setFailed("");
    try {
      await authed((token) => calendarApi.deleteCampaign({ id: c.id, sourceSystem: c.sourceSystem }, reason || undefined, token));
      setAsk(null);
      setToast(reason ? t("SHCC_MY_DELETED_WHY", { name: c.name, reason: reason.toLowerCase() }) : t("SHCC_MY_DELETED", { name: c.name }));
      await refresh(c.id);
      requestAnimationFrame(() => h1.current?.focus());
    } catch (error) {
      setFailed(error?.status === 401 ? "" : t("SHCC_MY_DELETE_FAILED"));
    } finally {
      setBusy(false);
    }
  };

  const save = async (details, name) => {
    const { c, reason } = edit;
    setBusy(true);
    setFailed("");
    try {
      await authed((token) => calendarApi.updateCampaign(details, reason || undefined, token));
      setEdit(null);
      setToast(t("SHCC_MY_SAVED", { name }));
      await refresh(c.id);
      backToOpener();
    } catch (error) {
      setFailed(error?.status === 401 ? "" : error?.message || t("SHCC_MY_SAVE_FAILED"));
    } finally {
      setBusy(false);
    }
  };

  const dismissAdded = useCallback(() => {
    setAdded("");
    navigate(location.pathname, { replace: true, state: null });
  }, [navigate, location.pathname]);
  // The "on the calendar" message goes away by itself after one minute.
  useEffect(() => {
    if (!added) return undefined;
    const timer = setTimeout(dismissAdded, 60000);
    return () => clearTimeout(timer);
  }, [added, dismissAdded]);
  const toLog = (c) => navigate(changesPath(c.id));
  const source = (c) => (manual(c) ? t("SHCC_MY_ADDED_MANUALLY") : t(sourceOf(c.source).label));

  return (
    <div className="my-page">
      <header className="cs-band">
        <div>
          <h1 ref={h1} tabIndex={-1}>
            {t("SHCC_MY_TITLE")}
          </h1>
          <p>{t("SHCC_MY_LEAD")}</p>
        </div>
        <div className="cs-band-actions">
          <Button label={t("SHCC_MY_ADD")} variation="primary" size="medium" icon="Add" onClick={addCampaign} />
        </div>
      </header>

      {added && (
        <div className="my-live" role="status">
          <div>
            <strong>{t("SHCC_MY_LIVE_TITLE")}</strong>
            <p>{t("SHCC_MY_LIVE_TEXT", { name: added })}</p>
            {addedId && (
              <div className="my-live-go">
                <Button
                  variation="primary"
                  size="medium"
                  label={t("SHCC_MY_LIVE_SEE")}
                  onClick={() => {
                    // The country's calendar, opened on the campaign's start date with its details showing.
                    const c = mine.find((x) => x.id === addedId);
                    if (c?.countryKey) navigate(countryPath(c.countryKey), { state: { openId: addedId } });
                    else navigate(`/campaigns/${encodeURIComponent(addedId)}`);
                  }}
                />
              </div>
            )}
          </div>
          <div className="my-live-close">
            <Button variation="link" size="medium" icon="Close" label="" ariaLabel={t("SHCC_MY_DISMISS")} title={t("SHCC_MY_DISMISS")} onClick={dismissAdded} />
          </div>
        </div>
      )}

      <div className="my-h2-row">
        <h2 className="my-h2">{t("SHCC_MY_ON_CALENDAR")}</h2>
        <span className="my-count">{n(mine.length, "SHCC_MY_N_CAMPAIGNS")}</span>
        {mine.length > 0 && (
          <div className="my-views" role="group" aria-label={t("SHCC_MY_SHOW_AS")}>
            <Toggle
              name="my-layout"
              options={[
                { code: "cards", name: t("SHCC_MY_AS_CARDS") },
                { code: "list", name: t("SHCC_MY_AS_LIST") },
              ]}
              optionsKey="name"
              selectedOption={layout}
              onSelect={(code) => setLayout(code)}
            />
          </div>
        )}
      </div>

      {isLoading ? (
        <Loader loaderText={t("SHCC_MY_LOADING")} />
      ) : isError ? (
        <AlertCard
          variant="error"
          label={t("SHCC_MY_LOAD_FAILED")}
          additionalElements={[<Button key="retry" label={t("SHCC_MY_TRY_AGAIN")} variation="secondary" onClick={() => refetch()} />]}
        />
      ) : !mine.length ? (
        <div className="my-empty">
          <p>{t("SHCC_MY_NONE_YET")}</p>
          <Button label={t("SHCC_MY_ADD")} variation="secondary" size="medium" icon="Add" onClick={addCampaign} />
        </div>
      ) : layout === "cards" ? (
        <ul className="my-grid">
          {mine.map((c) => {
            const d = diseaseOf(c.disease);
            const { s, e } = span(c);
            const st = statusOf(c, today);
            return (
              <li key={c.id}>
                <div className="my-card" style={{ "--c": d.colour, "--t": d.tint }}>
                  <span className="my-card-band">
                    <span className="my-card-disease">{t(d.label)}</span>
                    <Pill status={st} t={t} />
                  </span>
                  <span className="my-card-body">
                    {/* The link covers the whole card; the buttons below sit on top of it. */}
                    <Link className="my-card-name" {...onCalendar(c)}>
                      {c.name}
                    </Link>
                    <span className="my-card-line">
                      {countryName(c.countryKey)} · {fmtRange(s, e, locale)}
                    </span>
                    <span className="my-card-src">
                      <PlatformMark c={c} />
                      {manual(c) ? t("SHCC_MY_ADDED_MANUALLY") : t("SHCC_MY_FROM_PLATFORM", { platform: t(sourceOf(c.source).label) })}
                    </span>
                  </span>
                  <span className="my-card-foot">
                    <RowActions c={c} t={t} onAsk={onAsk} onLog={toLog} />
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="my-table-wrap">
          <table className="my-table">
            <thead>
              <tr>
                <th scope="col">{t("SHCC_MY_COL_CAMPAIGN")}</th>
                <th scope="col">{t("SHCC_MY_COL_COUNTRY")}</th>
                <th scope="col">{t("SHCC_MY_COL_DATES")}</th>
                <th scope="col">{t("SHCC_MY_COL_STATUS")}</th>
                <th scope="col">{t("SHCC_MY_COL_ADDED_THROUGH")}</th>
                <th scope="col">
                  <span className="my-sr">{t("SHCC_MY_COL_ACTIONS")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {mine.map((c) => {
                const d = diseaseOf(c.disease);
                const { s, e } = span(c);
                return (
                  <tr key={c.id}>
                    <th scope="row">
                      <Link className="my-t-name" {...onCalendar(c)}>
                        {c.name}
                      </Link>
                      <span className="my-t-dz" style={{ "--c": d.colour, "--t": d.tint }}>
                        {t(d.short)}
                      </span>
                    </th>
                    <td>{countryName(c.countryKey)}</td>
                    <td>{fmtRange(s, e, locale)}</td>
                    <td>
                      <Pill status={statusOf(c, today)} t={t} />
                    </td>
                    <td>
                      <span className="my-t-src">
                        <PlatformMark c={c} />
                        {source(c)}
                      </span>
                    </td>
                    <td>
                      <RowActions c={c} t={t} onAsk={onAsk} onLog={toLog} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {ask && (
        <ReasonDialog
          mode={ask.mode}
          name={ask.c.name}
          busy={busy}
          error={failed}
          onCancel={() => {
            setAsk(null);
            backToOpener();
          }}
          onContinue={(reason) => {
            if (ask.mode === "delete") {
              remove(ask.c, reason);
              return;
            }
            setEdit({ c: ask.c, reason });
            setAsk(null);
          }}
        />
      )}
      {edit && (
        <EditDialog
          c={edit.c}
          busy={busy}
          error={failed}
          onCancel={() => {
            setEdit(null);
            setFailed("");
            backToOpener();
          }}
          onSave={save}
        />
      )}
      {toast && <Toast type="success" label={toast} onClose={hideToast} />}
      {/* Kalenda, the chat, answers about the partner's country first. */}
      <AssistantPlace place={myCountry?.name || null} />
    </div>
  );
};

export default MyCampaignsPage;
