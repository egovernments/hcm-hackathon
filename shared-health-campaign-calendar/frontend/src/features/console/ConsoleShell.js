/**
 * The signed-in console's frame (design prototype AppShell): top bar with the DIGIT logo and the partner's
 * organisation, side nav (Home, My Campaigns, My Profile) and an Add Campaign action. Pages render in <Outlet/>
 * and get the signed-in partner as the outlet context. Anyone not signed in goes to the sign-in page.
 */
import { useEffect } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@egovernments/digit-ui-components";
import { BASENAME } from "../../config/appConfig";
import { ROUTES } from "../../config/routes";
import { Icon } from "./icons";
import { getToken, signOut, SIGNED_OUT } from "./session";
import { useConsoleText, useMe } from "./useConsole";
import "./console.css";

const NAV = [
  { to: ROUTES.MY_HOME, label: "SHCC_CS_NAV_HOME", icon: "home", end: true },
  { to: ROUTES.MY_CAMPAIGNS, label: "SHCC_CS_NAV_MY_CAMPAIGNS", icon: "calendar" },
  { to: ROUTES.MY_PROFILE, label: "SHCC_CS_NAV_PROFILE", icon: "person" },
];

export const initials = (text) =>
  String(text || "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("") || "?";

const ConsoleShell = () => {
  const { t } = useConsoleText();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const signedIn = Boolean(getToken());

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

  if (!signedIn) return <Navigate to={ROUTES.SIGN_IN} replace state={{ from: location.pathname }} />;

  const org = me?.organisation?.trim() || t("SHCC_CS_MY_ORGANISATION");

  return (
    <div className="cs">
      <a className="cs-skip" href="#cs-main">
        {t("SHCC_CS_SKIP")}
      </a>
      <header className="cs-top">
        <Link to={ROUTES.MY_HOME} className="cs-brand" aria-label={t("SHCC_CS_HOME_LINK")}>
          <img src={`${BASENAME}/digit-logo.png`} alt="DIGIT" />
          <span className="cs-brand-rule" aria-hidden="true" />
          <span className="cs-brand-name">{t("SHCC_APP_TITLE")}</span>
        </Link>
        <div className="cs-top-end">
          <Link className="cs-org" to={ROUTES.MY_PROFILE} aria-label={t("SHCC_CS_PROFILE_OF", { org })}>
            <span className="cs-org-mark" aria-hidden="true">
              {initials(org)}
            </span>
            <span className="cs-org-name">{org}</span>
          </Link>
          <Button className="cs-signout" variation="teritiary" size="medium" icon="Logout" label={t("SHCC_CS_SIGN_OUT")} onClick={signOut} />
        </div>
      </header>
      <div className="cs-body">
        <nav className="cs-nav" aria-label={t("SHCC_CS_NAV")}>
          <Link className="cs-nav-add" to={ROUTES.MY_ADD}>
            <Icon name="add" />
            <span>{t("SHCC_CS_ADD_CAMPAIGN")}</span>
          </Link>
          <ul>
            {NAV.map((item) => (
              <li key={item.to}>
                <NavLink className="cs-nav-item" to={item.to} end={item.end}>
                  <Icon name={item.icon} />
                  <span>{t(item.label)}</span>
                </NavLink>
              </li>
            ))}
          </ul>
          <div className="cs-nav-foot">
            <Link className="cs-link" to={ROUTES.HOME}>
              {t("SHCC_CS_PUBLIC_CALENDAR")}
            </Link>
            <p className="cs-powered">
              {t("SHCC_CS_POWERED_BY")} <img src={`${BASENAME}/digit-logo.png`} alt="DIGIT" />
            </p>
          </div>
        </nav>
        <main id="cs-main" className="cs-main" tabIndex={-1}>
          <Outlet context={{ me }} />
        </main>
      </div>
    </div>
  );
};

export default ConsoleShell;
