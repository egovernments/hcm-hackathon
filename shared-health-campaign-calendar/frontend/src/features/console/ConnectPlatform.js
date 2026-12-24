/**
 * "Connect another platform" (design prototype Connect.tsx): choose the platform, sign in, find the campaigns
 * there, tick the ones to add, publish. The calendar connects to DHIS2 (POST /v1/connectors/DHIS2/_find,
 * which saves nothing, then _publish); CommCare and Reveal are shown, marked as coming soon, as the service says
 * (GET /v1/connectors). The sign-in is kept on this page only and sent only to the calendar service.
 * Find and Publish both send the date window (fromDate/toDate): each campaign's dates are its first and last
 * activity inside it.
 */
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCard,
  Button,
  CheckBox,
  Dropdown,
  Loader,
  RadioButtons,
  Tag,
  TextInput,
} from "@egovernments/digit-ui-components";
import { ROUTES } from "../../config/routes";
import { calendarApi } from "../../services/calendarApi";
import { track, EVENTS } from "../../telemetry";
import { fmtRange, toDay } from "../calendar-view/dates";
import {
  canPick,
  checkConnection,
  checkPrograms,
  connectorErrorKey,
  emptyConnection,
  REMOTES,
  toConnection,
  toPrograms,
  toWindow,
  typeOf,
} from "./addCampaign";
import AddLayout, { ErrMsg, ErrorToast, Field, focusFirstError } from "./AddLayout";
import { AddIcon, PlatformMark } from "./addIcons";
import { authed } from "./session";
import { MINE_KEY, useConsoleText } from "./useConsole";
import { namesOnly } from "../../localization/enDigitLibrary";

const NAME = {
  DHIS2: "SHCC_SOURCE_NAME_DHIS2",
  COMMCARE: "SHCC_SOURCE_NAME_COMMCARE",
  REVEAL: "SHCC_SOURCE_NAME_REVEAL",
};
const ACTION = {
  WOULD_ADD: ["SHCC_AC_ACTION_WOULD_ADD", "success"],
  ALREADY_IN_CALENDAR: ["SHCC_AC_ACTION_ALREADY", "monochrome"],
  NEEDS_TYPE: ["SHCC_AC_ACTION_NEEDS_TYPE", "warning"],
  NEEDS_DATES: ["SHCC_AC_ACTION_NEEDS_DATES", "warning"],
  FAILED: ["SHCC_AC_ACTION_FAILED", "error"],
};

const datesOf = (p) => {
  const s = toDay(p.startDate);
  const e = toDay(p.endDate);
  return s !== null && e !== null ? fmtRange(s, e) : null;
};

const ConnectPlatform = ({ onBack }) => {
  const { t, n } = useConsoleText();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const connectors = useQuery({
    queryKey: ["connectors"],
    queryFn: () => calendarApi.listConnectors().then((r) => r?.Platforms || []),
    staleTime: Infinity,
  });
  const supported = (k) =>
    (connectors.data || []).some((p) => p.platform === k && p.supported);
  const [remote, setRemote] = useState("");
  const [conn, setConn] = useState(emptyConnection);
  const [find, setFind] = useState("idle"); // idle | finding | found | failed
  const [findError, setFindError] = useState("");
  const [found, setFound] = useState([]);
  const [picked, setPicked] = useState([]);
  const [choices, setChoices] = useState({});
  const [errors, setErrors] = useState({});
  const [state, setState] = useState("idle");
  const [failure, setFailure] = useState("");
  const result = useRef(null);
  const platform = remote ? t(NAME[remote]) : "";

  const fail = (e) => {
    setErrors(e);
    focusFirstError(e);
    return Object.keys(e).length > 0;
  };
  const reset = () => {
    setFind("idle");
    setFound([]);
    setPicked([]);
    setChoices({});
  };
  const setField = (patch) => {
    setConn((c) => ({ ...c, ...patch }));
    setErrors({});
    reset();
  };

  const findNow = async () => {
    if (fail(checkConnection(conn))) return;
    reset();
    setFind("finding");
    setFindError("");
    try {
      const res = await authed((token) =>
        calendarApi.findOnPlatform(
          remote,
          { Connection: toConnection(conn), ...toWindow(conn) },
          token,
        ),
      );
      setFound(res?.results || []);
      setFind("found");
    } catch (e) {
      // 401 is the calendar's own sign-in running out: the console signs out. DHIS2 refusing the sign-in is a 400.
      if (e?.status === 401) return;
      setFind("failed");
      const key = connectorErrorKey(e);
      setFindError(key ? t(key, { platform }) : e?.message ? `${t("SHCC_AC_FIND_FAILED")} ${e.message}` : t("SHCC_AC_FIND_FAILED"));
    }
    window.setTimeout(() => result.current?.focus(), 0);
  };

  /** Continue until the campaigns are found; then Publish adds the ones ticked. */
  const onContinue = () => {
    if (!remote) return void fail({ remote: ["SHCC_AC_ERR_REMOTE"] });
    if (find !== "found") return void fail({ find: ["SHCC_AC_ERR_FIND"] });
    if (!picked.length) return void fail({ picked: ["SHCC_AC_ERR_PICKED"] });
    const e = checkPrograms(found, picked, choices);
    if (
      fail(
        Object.fromEntries(Object.entries(e).map(([id, v]) => [`p-${id}`, v])),
      )
    )
      return;
    setErrors({});
    publish();
  };

  const publish = async () => {
    setState("publishing");
    setFailure("");
    try {
      const res = await authed((token) =>
        calendarApi.publishFromPlatform(
          remote,
          {
            Connection: toConnection(conn),
            ...toWindow(conn),
            programs: toPrograms(found, picked, choices),
          },
          token,
        ),
      );
      const added = (res?.results || []).filter((r) => r.action === "ADDED");
      added.forEach((r) =>
        track(EVENTS.CAMPAIGN_ADDED, {
          source: remote.toLowerCase(),
          campaign_type: r.campaignType || "",
        }),
      );
      await queryClient.invalidateQueries({ queryKey: MINE_KEY });
      await queryClient.invalidateQueries({ queryKey: ["calendar-campaigns"] });
      if (!added.length) {
        setState("idle");
        setFailure(t("SHCC_AC_PUBLISH_NONE"));
        return;
      }
      navigate(ROUTES.MY_CAMPAIGNS, {
        state: {
          added: added.map((r) => r.campaignName || r.programName).join(", "),
          addedId: added[0].campaignId || null,
        },
      });
    } catch (e) {
      if (e?.status === 401) return;
      setState("idle");
      const key = connectorErrorKey(e);
      setFailure(key ? t(key, { platform }) : e?.message || t("SHCC_AC_ADD_FAILED"));
    }
  };

  const err = (k) => errors[k];
  const body = (
    <>
      <section className="ac-box" aria-labelledby="ac-plat-h">
        <h2 id="ac-plat-h">{t("SHCC_AC_PLATFORM")}</h2>
        {connectors.isLoading ? (
          <Loader loaderText={t("SHCC_AC_LOADING")} />
        ) : (
          <div
            className="ac-plats"
            id="ac-remote-wrap"
            role="radiogroup"
            aria-labelledby="ac-plat-h"
            aria-describedby={err("remote") ? "ac-remote-error" : undefined}
          >
            {err("remote") && (
              <ErrMsg id="ac-remote-error" error={err("remote")} />
            )}
            {REMOTES.map((k) => {
              const ok = supported(k);
              return (
                <label
                  key={k}
                  className={`ac-plat${remote === k ? " is-on" : ""}${ok ? "" : " is-off"}`}
                >
                  <input
                    type="radio"
                    name="ac-remote"
                    checked={remote === k}
                    disabled={!ok}
                    onChange={() => {
                      setRemote(k);
                      setErrors({});
                      reset();
                    }}
                  />
                  <span className="ac-plat-logo">
                    <PlatformMark k={k} />
                  </span>
                  <span className="ac-plat-text">
                    <strong>{t(NAME[k])}</strong>
                    {ok ? (
                      <span>{t("SHCC_AC_CONNECTS_NOW")}</span>
                    ) : (
                      <Tag type="monochrome" label={t("SHCC_AC_COMING_SOON")} />
                    )}
                  </span>
                  {remote === k && (
                    <span className="ac-plat-tick" aria-hidden="true">
                      <AddIcon name="check" size={14} />
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        )}
        {connectors.isError && (
          <AlertCard
            variant="error"
            label={t("SHCC_AC_CONNECTORS_FAILED")}
            text={t("SHCC_AC_TRY_AGAIN_LATER")}
          />
        )}
      </section>

      {remote && (
        <section className="ac-box" aria-labelledby="ac-sign-h">
          <h2 id="ac-sign-h">{t("SHCC_AC_SIGN_IN_TO", { platform })}</h2>
          <p className="ac-box-lead">
            {t("SHCC_AC_SIGN_IN_LEAD", { platform })}
          </p>
          <AlertCard
            label={t("SHCC_AC_WHAT_WE_READ")}
            additionalElements={[<p key="read">{t("SHCC_AC_WE_ONLY_READ")}</p>]}
          />
          <div className="ac-signin">
            <Field
              id="url"
              label={t("SHCC_AC_URL", { platform })}
              desc={t("SHCC_AC_URL_HINT")}
              error={err("url")}
            >
              <TextInput
                id="ac-url"
                name="url"
                type="url"
                value={conn.url}
                error={err("url") ? t(err("url")[0]) : undefined}
                onChange={(e) => setField({ url: e.target.value })}
              />
            </Field>
            <Field id="how" label={t("SHCC_AC_SIGN_IN_WITH")} labelFor={false}>
              <RadioButtons
                name="ac-how"
                options={[
                  { code: "password", name: t("SHCC_AC_HOW_PASSWORD") },
                  { code: "token", name: t("SHCC_AC_HOW_TOKEN") },
                ]}
                optionsKey="name"
                selectedOption={{
                  code: conn.how,
                  name: t(
                    conn.how === "token"
                      ? "SHCC_AC_HOW_TOKEN"
                      : "SHCC_AC_HOW_PASSWORD",
                  ),
                }}
                onSelect={(o) => setField({ how: o.code })}
                alignVertical={false}
              />
            </Field>
            {conn.how === "token" ? (
              <Field
                id="token"
                label={t("SHCC_AC_TOKEN")}
                desc={t("SHCC_AC_TOKEN_HINT")}
                error={err("token")}
              >
                <TextInput
                  id="ac-token"
                  name="token"
                  type="password"
                  value={conn.token}
                  autoComplete="off"
                  error={err("token") ? t(err("token")[0]) : undefined}
                  onChange={(e) => setField({ token: e.target.value })}
                />
              </Field>
            ) : (
              <>
                <Field
                  id="username"
                  label={t("SHCC_AC_USERNAME")}
                  error={err("username")}
                >
                  <TextInput
                    id="ac-username"
                    name="username"
                    value={conn.username}
                    autoComplete="username"
                    error={err("username") ? t(err("username")[0]) : undefined}
                    onChange={(e) => setField({ username: e.target.value })}
                  />
                </Field>
                <Field
                  id="password"
                  label={t("SHCC_AC_PASSWORD")}
                  error={err("password")}
                >
                  <TextInput
                    id="ac-password"
                    name="password"
                    type="password"
                    value={conn.password}
                    autoComplete="current-password"
                    error={err("password") ? t(err("password")[0]) : undefined}
                    onChange={(e) => setField({ password: e.target.value })}
                  />
                </Field>
              </>
            )}
            {/* The two dates sit side by side on one line; the help under them is for both. */}
            <div className="ac-window">
              <div className="ac-grid">
                {["from", "to"].map((w) => (
                  <Field
                    key={w}
                    id={w}
                    label={t(w === "from" ? "SHCC_AC_WINDOW_FROM" : "SHCC_AC_WINDOW_TO")}
                    error={err(w)}
                  >
                    <TextInput
                      id={`ac-${w}`}
                      name={w}
                      type="date"
                      value={conn[w]}
                      error={err(w) ? t(err(w)[0]) : undefined}
                      onChange={(e) => setField({ [w]: e.target.value })}
                    />
                  </Field>
                ))}
              </div>
              <p className="ac-desc">{t("SHCC_AC_WINDOW_HINT", { platform })}</p>
            </div>
          </div>
          <div className="ac-find" id="ac-find-wrap">
            <Button
              variation="secondary"
              size="medium"
              icon="Search"
              label={t(find === "finding" ? "SHCC_AC_FINDING" : "SHCC_AC_FIND")}
              onClick={() => find !== "finding" && findNow()}
            />
            {/* Signing in and reading the programs takes about 10 seconds. */}
            {find === "finding" && <Loader loaderText={t("SHCC_AC_SIGNING_IN", { platform })} />}
            <p
              ref={result}
              tabIndex={-1}
              className={`ac-status${find === "failed" ? " is-error" : find === "found" ? " is-ok" : ""}`}
              role="status"
            >
              {find === "found" &&
                n(found.length, "SHCC_AC_FOUND", { platform })}
              {find === "failed" && findError}
            </p>
          </div>
          {err("find") && <ErrMsg id="ac-find-error" error={err("find")} />}
        </section>
      )}

      {find === "found" && (
        <section className="ac-box" aria-labelledby="ac-found-h">
          <h2 id="ac-found-h">{t("SHCC_AC_CHOOSE_CAMPAIGNS")}</h2>
          <p className="ac-box-lead">{t("SHCC_AC_CHOOSE_CAMPAIGNS_LEAD")}</p>
          <div className="ac-found" id="ac-picked-wrap">
            {err("picked") && (
              <ErrMsg id="ac-picked-error" error={err("picked")} />
            )}
            {!found.length && (
              <p className="ac-desc">{t("SHCC_AC_NONE_FOUND")}</p>
            )}
            {found.map((p) => {
              const on = picked.includes(p.programId);
              const [actionKey, tagType] = ACTION[p.action] || ACTION.FAILED;
              const dates = datesOf(p);
              const c = choices[p.programId] || {};
              const setChoice = (patch) => {
                setChoices((x) => ({
                  ...x,
                  [p.programId]: { ...c, ...patch },
                }));
                setErrors({});
              };
              const typeOptions = (p.typeChoices || []).map((code) => ({
                code,
                name: typeOf(code)?.name || code,
              }));
              return (
                <div
                  key={p.programId}
                  className={`ac-row${on ? " is-on" : ""}`}
                  id={`ac-p-${p.programId}-wrap`}
                >
                  <div className="ac-row-main">
                    <CheckBox
                      label={p.campaignName || p.programName}
                      checked={on}
                      disabled={!canPick(p)}
                      onChange={(e) => {
                        setPicked(
                          e.target.checked
                            ? [...picked, p.programId]
                            : picked.filter((x) => x !== p.programId),
                        );
                        setErrors({});
                      }}
                    />
                    <span className="ac-row-text">
                      <span>
                        <AddIcon name="schedule" size={16} />
                        {dates || t("SHCC_AC_NO_DATES")}
                      </span>
                      {p.flags > 0 && (
                        <span>{n(p.flags, "SHCC_AC_FLAGS")}</span>
                      )}
                      {(p.errors || []).map((x, i) => (
                        <span key={i} className="ac-row-err">
                          {x.message || x.code}
                        </span>
                      ))}
                    </span>
                    <Tag type={tagType} label={t(actionKey)} />
                  </div>
                  {on && p.action === "NEEDS_TYPE" && (
                    <Field
                      id={`p-${p.programId}-type`}
                      label={t("SHCC_AC_CAMPAIGN_TYPE")}
                      labelFor={false}
                    >
                      <Dropdown
                        option={typeOptions}
                        optionKey="name"
                        selected={typeOptions.find(
                          (o) => o.code === c.campaignType,
                        )}
                        select={(o) => setChoice({ campaignType: o.code })}
                        placeholder={t("SHCC_AC_CHOOSE_TYPE")}
                        ariaLabel={t("SHCC_AC_TYPE_OF", {
                          name: p.campaignName || p.programName,
                        })}
                        t={namesOnly(t)}
                      />
                    </Field>
                  )}
                  {on && p.action === "NEEDS_DATES" && (
                    <div className="ac-grid">
                      {["start", "end"].map((w) => (
                        <Field
                          key={w}
                          id={`p-${p.programId}-${w}`}
                          label={t(
                            w === "start" ? "SHCC_AC_START" : "SHCC_AC_END",
                          )}
                        >
                          <TextInput
                            id={`ac-p-${p.programId}-${w}`}
                            name={`p-${p.programId}-${w}`}
                            type="date"
                            value={c[w] || ""}
                            onChange={(e) => setChoice({ [w]: e.target.value })}
                          />
                        </Field>
                      ))}
                    </div>
                  )}
                  {err(`p-${p.programId}`) && (
                    <ErrMsg
                      id={`ac-p-${p.programId}-error`}
                      error={err(`p-${p.programId}`)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
      {failure && <ErrorToast title={t("SHCC_AC_ADD_FAILED_TITLE")} text={failure} onClose={() => setFailure("")} />}
    </>
  );

  const busy = state !== "idle";
  return (
    <AddLayout
      screen="connect"
      title={t("SHCC_AC_TITLE_CONNECT")}
      lead={t("SHCC_AC_LEAD_CONNECT")}
      onBack={onBack}
      primary={
        <Button
          variation="primary"
          size="medium"
          label={t(
            busy
              ? "SHCC_AC_PUBLISHING"
              : find === "found"
                ? "SHCC_AC_PUBLISH"
                : "SHCC_AC_CONTINUE",
          )}
          onClick={onContinue}
          isDisabled={busy}
        />
      }
    >
      {body}
    </AddLayout>
  );
};

export default ConnectPlatform;
