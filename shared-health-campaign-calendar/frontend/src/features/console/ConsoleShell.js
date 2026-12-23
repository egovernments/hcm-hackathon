/**
 * The signed-in console's frame (design prototype AppShell): a top bar with the DIGIT logo (to their Home),
 * a bell for recent changes to the partner's campaigns and their organisation (to My Profile); a side nav with Home,
 * My Campaigns and My Profile. Pages render in <Outlet/> and get the signed-in partner as the outlet context.
 * Anyone not signed in goes to the sign-in page; a partner who has not finished first sign-in goes to set-up.
 * Signed in, the browser's Back (or Forward) cannot leave these pages for the public globe or the sign-in pages:
 * links to the public calendar (the country finder, View, See All Campaigns) are the way out.
 */
import { useEffect } from "react";
import { Link, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { BASENAME } from "../../config/appConfig";
import { ROUTES } from "../../config/routes";
import { logoSrc } from "../../services/logo";
import { jumpTo, unreadOf } from "./homeData";
import { Icon } from "./icons";
import { needsSetup, useLocalProfile } from "./profileStore";
import { getToken, SIGNED_OUT } from "./session";
import { changedLast, useConsoleText, useHistories, useMe, useMyCampaigns } from "./useConsole";
import "./console.css";

// Add Campaign and the Change Log belong to My Campaigns, so it stays marked there.
const NAV = [
  { to: ROUTES.MY_HOME, label: "SHCC_CS_NAV_HOME", icon: "home", end: true },
  { to: ROUTES.MY_CAMPAIGNS, label: "SHCC_CS_NAV_MY_CAMPAIGNS", icon: "calendar", also: [ROUTES.MY_ADD, ROUTES.MY_CHANGES] },
  { to: ROUTES.MY_PROFILE, label: "SHCC_CS_NAV_PROFILE", icon: "person" },
];

export const initials = (text) =>
  String(text || "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("") || "?";

/** The console's own addresses (/my and below); Back may move between them freely. */
export const isConsolePath = (path) => path === ROUTES.MY_HOME || path.startsWith(`${ROUTES.MY_HOME}/`);

/** The path of the address in the browser's bar, without the site's base. */
const pathNow = () => {
  const p = window.location.pathname;
  return (BASENAME && p.startsWith(BASENAME) ? p.slice(BASENAME.length) : p).replace(/\/+$/, "") || "/";
};

/**
 * Back (or Forward) out of the console onto the globe or the sign-in pages is undone: the router has already
 * handled that popstate (its listener came first), so the guard sends it back to the console's last page with
 * replace. The guard listens once and for good; the shell tells it the page and forgets it shortly after the
 * partner leaves by a link (links push a page and never fire popstate). Signed out, it does nothing.
 */
const backGuard = { here: null, navigate: null, clear: 0, listening: false };
const onBackOut = () => {
  const { here, navigate } = backGuard;
  if (!here || !navigate || !getToken() || isConsolePath(pathNow())) return;
  navigate(here, { replace: true, state: here.state });
};

/** The bell: how many updates on the partner's campaigns are new (Home's Updates); it opens them with focus there. */
const Bell = ({ seenAt }) => {
  const { t, n } = useConsoleText();
  const { mine } = useMyCampaigns();
  const { items } = useHistories(changedLast(mine));
  const count = unreadOf(items, seenAt, Date.now()).length;
  return (
    <Link
      className="cs-bell"
      to={`${ROUTES.MY_HOME}#cs-updates`}
      aria-label={count ? n(count, "SHCC_CS_BELL_NEW") : t("SHCC_CS_BELL_NONE")}
      onClick={() => window.setTimeout(() => jumpTo("cs-updates"), 50)}
    >
      <Icon name="bell" size={22} />
      {count > 0 && (
        <span className="cs-badge" aria-hidden="true">
          {count > 9 ? "9+" : count}
        </span>
      )}
    </Link>
  );
};

const ConsoleShell = () => {
  const { t } = useConsoleText();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const profile = useLocalProfile(me?.id);
  const signedIn = Boolean(getToken());
  const ready = signedIn && Boolean(me) && !needsSetup(me);

  // A 401 anywhere in the console signs out: go back to the sign-in page and forget their data.
  useEffect(() => {
    const out = () => {
      queryClient.removeQueries({ queryKey: ["console-me"] });
      queryClient.removeQueries({ queryKey: ["console-mine"] });
      navigate(ROUTES.SIGN_IN, { replace: true });
    };
    window.addEventListener(SIGNED_OUT, out);
    return () => window.removeEventListener(SIGNED_OUT, out);
  }, [navigate, queryClient]);

  // Where the console is now, so Back out of it can be undone (see backGuard).
  useEffect(() => {
    if (!ready) return undefined;
    clearTimeout(backGuard.clear);
    backGuard.here = { pathname: location.pathname, search: location.search, hash: location.hash, state: location.state };
    backGuard.navigate = navigate;
    if (!backGuard.listening) {
      window.addEventListener("popstate", onBackOut);
      backGuard.listening = true;
    }
    // Leaving by a link: forget the console's page once the leaving is over. Back out of the console also
    // unmounts the shell first, so the guard must still know the page while that popstate is handled.
    return () => {
      backGuard.clear = setTimeout(() => {
        backGuard.here = null;
      }, 0);
    };
  }, [ready, location, navigate]);

  // A new page starts at the top.
  useEffect(() => {
    if (!location.hash) window.scrollTo?.(0, 0);
  }, [location.pathname, location.hash]);

  // Adding starts with the campaign, not with signing in.
  if (!signedIn && location.pathname === ROUTES.MY_ADD) return <Navigate to={ROUTES.ADD} replace />;
  if (!signedIn) return <Navigate to={ROUTES.SIGN_IN} replace state={{ from: location.pathname }} />;
  if (needsSetup(me)) return <Navigate to={ROUTES.MY_SETUP} replace />;

  const org = me?.organisation?.trim() || t("SHCC_CS_MY_ORGANISATION");
  const path = location.pathname.replace(/\/+$/, "") || "/";
  const current = (item) =>
    (item.end ? path === item.to : path === item.to || path.startsWith(`${item.to}/`)) || Boolean(item.also?.some((p) => path.startsWith(p)));

  return (
    <div className="cs">
      <a className="cs-skip" href="#cs-main">
        {t("SHCC_CS_SKIP")}
      </a>
      <header className="cs-top">
        <Link to={ROUTES.MY_HOME} className="cs-brand" aria-label={t("SHCC_CS_LOGO_HOME")}>
          <img src={`${BASENAME}/digit-logo.png`} alt="" />
        </Link>
        <div className="cs-top-end">
          {me && <Bell seenAt={profile.seenAt} />}
          <span className="cs-top-rule" aria-hidden="true" />
          <Link className="cs-org" to={ROUTES.MY_PROFILE} aria-label={t("SHCC_CS_PROFILE_OF", { org })}>
            {me?.logoUrl ? (
              <img className="cs-org-logo" src={logoSrc(me.logoUrl)} alt="" />
            ) : (
              <span className="cs-org-mark" aria-hidden="true">
                {initials(org)}
              </span>
            )}
            <span className="cs-org-name">{org}</span>
          </Link>
        </div>
      </header>
      <div className="cs-body">
        <nav className="cs-nav" aria-label={t("SHCC_CS_NAV")}>
          <ul>
            {NAV.map((item) => (
              <li key={item.to}>
                <Link className="cs-nav-item" to={item.to} aria-current={current(item) ? "page" : undefined}>
                  <Icon name={item.icon} />
                  <span>{t(item.label)}</span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="cs-nav-foot">
            <p className="cs-powered">
              {t("SHCC_CS_POWERED_BY")} <img src={`${BASENAME}/digit-logo.png`} alt="DIGIT" />
            </p>
          </div>
        </nav>
        <main id="cs-main" className="cs-main" tabIndex={-1}>
          <Outlet context={{ me, profile }} />
        </main>
      </div>
    </div>
  );
};

export default ConsoleShell;
