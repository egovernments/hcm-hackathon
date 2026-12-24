/**
 * First sign-in (design prototype SetupFlow, Language and Questions): after Google's sign-in (step 1, SignInPage),
 * five short steps before the console. Language, the name to call them by, the organisation (name and type), the
 * country they are in, and its logo (optional, last). A split card: a picture that follows the answers on the left,
 * the form on the right, with Back, "Step N of 6" and a segmented bar pinned on top and the main button at the bottom.
 * The card is SetupFrame, shared with step 1. DIGIT components (Dropdown, TextInput, Button, Loader) are used as they come.
 *
 * The service keeps the organisation, its type and its logo (POST /v1/auth/me, master-data codes). The name, language
 * and country are kept in this browser only (profileStore): the service has no place for them yet.
 * Then the partner adds their first campaign.
 */
import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Dropdown, Loader, TextInput } from "@egovernments/digit-ui-components";
import ButtonBar from "../../components/ButtonBar";
import { masterData } from "../../config/masterData";
import { ROUTES } from "../../config/routes";
import { namesOnly } from "../../localization/enDigitLibrary";
import { currentLanguage, setLanguage, siteLanguages } from "../../localization/language";
import { calendarApi } from "../../services/calendarApi";
import { logoProblem, logoSrc, readLogo } from "../../services/logo";
import { loadProfile, needsSetup, saveProfile } from "./profileStore";
import { authed, getToken, signOut } from "./session";
import { CountryArt, LanguageArt, LogoArt, NameArt, OrganisationArt } from "./SetupArt";
import SetupFrame from "./SetupFrame";
import { ME_KEY, useConsoleText, useMe } from "./useConsole";
import "./console.css";
import "./setup.css";

const STEPS = [
  { key: "language", title: "SHCC_SU_LANGUAGE_TITLE", lead: "SHCC_SU_LANGUAGE_LEAD" },
  { key: "name", title: "SHCC_SU_NAME_TITLE", lead: "SHCC_SU_NAME_LEAD" },
  { key: "organisation", title: "SHCC_SU_ORG_TITLE", lead: "SHCC_SU_ORG_LEAD" },
  { key: "country", title: "SHCC_SU_COUNTRY_TITLE", lead: "SHCC_SU_COUNTRY_LEAD" },
  { key: "logo", title: "SHCC_SU_LOGO_TITLE", lead: "SHCC_SU_LOGO_LEAD", optional: true },
];
// Google's sign-in (SignInPage, in the same card) is step 1 of the six.
const BEFORE = 1;

const LANGUAGES = siteLanguages();
/** A language's own name, then its English name, as the prototype lists them: "Français (French)", "English". */
const englishName = (code) => {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code);
  } catch {
    return "";
  }
};
const languageName = (l) => {
  const english = englishName(l.code);
  return english && english !== l.name ? `${l.name} (${english})` : l.name;
};
const ORG_TYPES = masterData.OrganisationTypes.filter((o) => o.active);
/** Every country, by name (master-data Countries, ISO 3166 alpha-3 codes). */
export const COUNTRIES = masterData.Countries.filter((c) => c.active)
  .map((c) => ({ code: c.code, name: c.name }))
  .sort((x, y) => x.name.localeCompare(y.name));

/** Capitalises the first letter as people type, so "amina" becomes "Amina". */
export const capFirst = (v) => v.replace(/^\s*\S/, (c) => c.toUpperCase());

/** The checks of one step: { field: messageKey }, in the order they are shown. Empty when the step is fine. */
export const checkSetupStep = (key, a) => {
  const e = {};
  if (key === "name" && !a.name.trim()) e.name = "SHCC_SU_NAME_REQUIRED";
  if (key === "organisation") {
    if (!a.organisation.trim()) e.organisation = "SHCC_SU_ORG_NAME_REQUIRED";
    if (!a.organisationType) e.organisationType = "SHCC_SU_ORG_TYPE_REQUIRED";
  }
  if (key === "country" && !a.country) e.country = "SHCC_SU_COUNTRY_REQUIRED";
  return e;
};

/** An error under a field, as the prototype's: bold, in the error colour, read as "Error: …". */
const ErrorText = ({ id, children }) => {
  const { t } = useConsoleText();
  return (
    <p id={id} className="sf-error">
      <span className="sf-sr">{t("SHCC_SU_ERROR")} </span>
      {children}
    </p>
  );
};

/** The red asterisk after the label of a question that must be answered; screen readers hear "required". */
const Req = () => {
  const { t } = useConsoleText();
  return (
    <>
      <span className="sf-req" aria-hidden="true">
        {" *"}
      </span>
      <span className="sf-sr"> {t("SHCC_SU_REQUIRED")}</span>
    </>
  );
};

/** A labelled DIGIT TextInput: label, the input, its error, then the hint. */
const TextField = ({ id, label, hint, value, error, inputRef, onChange, autoComplete }) => (
  <div className={`sf-field${error ? " has-error" : ""}`}>
    <label htmlFor={id}>
      {label}
      <Req />
    </label>
    <TextInput
      id={id}
      name={id}
      type="text"
      label={label}
      inputRef={inputRef}
      value={value}
      autoComplete={autoComplete}
      error={error || undefined}
      errorStyle={!!error}
      aria-describedby={error ? `${id}-error` : undefined}
      onChange={(e) => onChange(e.target.value)}
    />
    {error && <ErrorText id={`${id}-error`}>{error}</ErrorText>}
    {hint && <p className="sf-help">{hint}</p>}
  </div>
);

const CloudUpload = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
    <path
      fill="currentColor"
      d="M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.994 5.994 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM14 13v4h-4v-4H7l5-5 5 5h-3z"
    />
  </svg>
);

const SetupSteps = ({ me }) => {
  const { t } = useConsoleText();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const heading = useRef(null);
  const nameRef = useRef(null);
  const orgRef = useRef(null);
  const [at, setAt] = useState(0);
  const [a, setA] = useState(() => {
    const kept = loadProfile(me.id);
    return {
      // The language kept before, else the one the site shows now (the browser's, on a first visit).
      language: LANGUAGES.some((l) => l.code === kept.language) ? kept.language : currentLanguage(),
      name: capFirst(kept.name || me.name || ""),
      organisation: me.organisation || "",
      organisationType: me.organisationType || "",
      country: COUNTRIES.some((c) => c.code === kept.country) ? kept.country : "",
      logo: logoSrc(me.logoUrl), // a data URL once a new one is chosen
    };
  });
  const [errors, setErrors] = useState({});
  const [over, setOver] = useState(false);
  const logoIn = useRef(null);
  const [logoError, setLogoError] = useState("");
  const [state, setState] = useState("idle"); // idle | saving | failed
  const step = STEPS[at];

  useEffect(() => {
    document.title = `${t("SHCC_SU_PAGE_TITLE")} · ${t("SHCC_APP_TITLE")}`;
  }, [t]);
  // Each new step announces itself by moving focus to its heading, and starts with no errors.
  useEffect(() => {
    heading.current?.focus();
    setErrors({});
  }, [at]);

  const update = (patch) => setA((x) => ({ ...x, ...patch }));
  const clear = (key) => setErrors((x) => ({ ...x, [key]: "" }));

  const finish = async (answers) => {
    setState("saving");
    try {
      const res = await authed((token) =>
        calendarApi.updateMe(token, {
          organisation: answers.organisation.trim(),
          organisationType: answers.organisationType,
          ...(answers.logo !== logoSrc(me.logoUrl) && { logo: answers.logo }),
        })
      );
      saveProfile(me.id, { name: answers.name.trim(), language: answers.language, country: answers.country });
      // Leave first, so the page's own guard never sends a finished partner Home instead of to Add Campaign.
      navigate(ROUTES.MY_ADD, { replace: true });
      queryClient.setQueryData(ME_KEY, res?.User || { ...me, organisation: answers.organisation.trim() });
    } catch (error) {
      if (error?.status === 401) return; // signed out: the next console page asks them to sign in again
      if (error?.code === "INVALID_LOGO") {
        setLogoError(error.message); // the service says what is wrong with the picture
        setState("idle");
        return;
      }
      setState("failed");
    }
  };

  const onNext = (answers = a) => {
    if (at < STEPS.length - 1) setAt(at + 1);
    else finish(answers);
  };

  const submit = (e) => {
    e?.preventDefault();
    if (state === "saving") return;
    const found = checkSetupStep(step.key, a);
    setErrors(found);
    if (found.name) return nameRef.current?.focus();
    if (found.organisation) return orgRef.current?.focus();
    if (found.organisationType) return requestAnimationFrame(() => document.querySelector("#sf-type input")?.focus());
    if (found.country) return requestAnimationFrame(() => document.querySelector("#sf-country input")?.focus());
    onNext();
  };

  const back = () => {
    setState("idle");
    if (at > 0) return setAt(at - 1);
    // Before the first question there is only Google's sign-in: go back to it.
    signOut();
    navigate(ROUTES.SIGN_IN, { replace: true });
  };

  const takeLogo = async (file) => {
    if (!file) return;
    const problem = logoProblem(file);
    if (problem) {
      setLogoError(t(problem === "size" ? "SHCC_CS_LOGO_TOO_BIG" : "SHCC_SU_LOGO_WRONG_TYPE"));
      return;
    }
    setLogoError("");
    const logo = await readLogo(file).catch(() => null);
    if (logo) update({ logo });
    else setLogoError(t("SHCC_SU_LOGO_WRONG_TYPE"));
  };

  const art = {
    language: <LanguageArt chosen={a.language} />,
    name: <NameArt name={a.name} t={t} />,
    organisation: <OrganisationArt org={a.organisation} logo={a.logo} t={t} />,
    country: <CountryArt name={COUNTRIES.find((c) => c.code === a.country)?.name || ""} t={t} />,
    logo: <LogoArt org={a.organisation} logo={a.logo} t={t} />,
  }[step.key];

  const languageOptions = LANGUAGES.map((l) => ({ code: l.code, name: languageName(l) }));
  const typeOptions = ORG_TYPES.map((o) => ({ code: o.code, name: t(o.labelKey) }));
  const last = at === STEPS.length - 1;
  const primary = last ? (state === "saving" ? "SHCC_SU_SAVING" : "SHCC_SU_FINISH") : "SHCC_SU_CONTINUE";

  return (
    <SetupFrame
      n={at + 1 + BEFORE}
      optional={!!step.optional}
      art={art}
      artKey={step.key}
      onBack={back}
      headingRef={heading}
      title={t(step.title)}
      lead={t(step.lead)}
    >
      <form onSubmit={submit} noValidate className="sf-fields">
        {step.key === "language" && (
          <div className="sf-field">
            <label id="sf-language-label">{t("SHCC_SU_LANGUAGE")}</label>
            <div aria-labelledby="sf-language-label">
              <Dropdown
                option={languageOptions}
                optionKey="name"
                selected={languageOptions.find((o) => o.code === a.language)}
                select={(o) => {
                  update({ language: o.code });
                  // The site changes language at once, so the next steps are already in it.
                  setLanguage(o.code).catch(() => {});
                }}
                isSearchable={false}
                ariaLabel={t("SHCC_SU_LANGUAGE")}
                t={namesOnly(t)}
              />
            </div>
          </div>
        )}

        {step.key === "name" && (
          <TextField
            id="sf-name"
            label={t("SHCC_SU_NAME")}
            hint={t("SHCC_SU_NAME_HINT")}
            value={a.name}
            error={errors.name ? t(errors.name) : ""}
            inputRef={nameRef}
            autoComplete="name"
            onChange={(v) => {
              update({ name: capFirst(v) });
              clear("name");
            }}
          />
        )}

        {step.key === "organisation" && (
          <>
            <TextField
              id="sf-org"
              label={t("SHCC_SU_ORG_NAME")}
              value={a.organisation}
              error={errors.organisation ? t(errors.organisation) : ""}
              inputRef={orgRef}
              autoComplete="organization"
              onChange={(v) => {
                update({ organisation: capFirst(v) });
                clear("organisation");
              }}
            />
            <div className={`sf-field${errors.organisationType ? " has-error" : ""}`}>
              <label id="sf-type-label">
                {t("SHCC_SU_ORG_TYPE")}
                <Req />
              </label>
              <div id="sf-type" aria-labelledby="sf-type-label">
                <Dropdown
                  option={typeOptions}
                  optionKey="name"
                  selected={typeOptions.find((o) => o.code === a.organisationType)}
                  select={(o) => {
                    update({ organisationType: o.code });
                    clear("organisationType");
                  }}
                  placeholder={t("SHCC_SU_ORG_TYPE_PLACEHOLDER")}
                  isSearchable={false}
                  ariaLabel={t("SHCC_SU_ORG_TYPE")}
                  t={namesOnly(t)}
                />
              </div>
              {errors.organisationType && <ErrorText id="sf-type-error">{t(errors.organisationType)}</ErrorText>}
            </div>
          </>
        )}

        {step.key === "country" && (
          <div className={`sf-field${errors.country ? " has-error" : ""}`}>
            <label id="sf-country-label">
              {t("SHCC_SU_COUNTRY")}
              <Req />
            </label>
            <div id="sf-country" aria-labelledby="sf-country-label">
              <Dropdown
                option={COUNTRIES}
                optionKey="name"
                selected={COUNTRIES.find((c) => c.code === a.country)}
                select={(o) => {
                  update({ country: o.code });
                  clear("country");
                }}
                placeholder={t("SHCC_SU_COUNTRY_PLACEHOLDER")}
                isSearchable
                ariaLabel={t("SHCC_SU_COUNTRY")}
                t={namesOnly(t)}
              />
            </div>
            {errors.country && <ErrorText id="sf-country-error">{t(errors.country)}</ErrorText>}
          </div>
        )}

        {step.key === "logo" && (
          <div
            className={`sf-logo${over ? " is-over" : ""}${logoError ? " has-error" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              takeLogo(e.dataTransfer?.files?.[0]);
            }}
          >
            <span className="sf-label" id="sf-logo-label">
              {t("SHCC_SU_LOGO")}
            </span>
            <div className="sf-logo-row">
              <span className="sf-logo-box" aria-hidden="true">
                {a.logo ? <img src={a.logo} alt="" /> : <CloudUpload />}
              </span>
              {/* The file input is hidden; DIGIT Buttons open it and take the logo away. */}
              <input
                ref={logoIn}
                className="sf-file"
                type="file"
                accept="image/png,image/svg+xml,image/jpeg"
                aria-labelledby="sf-logo-label"
                aria-describedby={`sf-logo-help${logoError ? " sf-logo-error" : ""}`}
                tabIndex={-1}
                onChange={(e) => {
                  takeLogo(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <Button
                variation="secondary"
                size="medium"
                label={t(a.logo ? "SHCC_SU_LOGO_REPLACE" : "SHCC_SU_LOGO_UPLOAD")}
                ariaLabel={t(a.logo ? "SHCC_SU_LOGO_REPLACE" : "SHCC_SU_LOGO_UPLOAD")}
                onClick={() => logoIn.current?.click()}
              />
              {a.logo && (
                <Button variation="link" size="medium" label={t("SHCC_SU_LOGO_REMOVE")} onClick={() => {
                    update({ logo: "" });
                    setLogoError("");
                  }} />
              )}
            </div>
            {logoError && <ErrorText id="sf-logo-error">{logoError}</ErrorText>}
            <p className="sf-help" id="sf-logo-help">
              {t("SHCC_SU_LOGO_TYPES")}
            </p>
          </div>
        )}

        {/* The main action stays pinned to the bottom of the form. */}
        <ButtonBar className="sf-actions">
          {state === "failed" && (
            <p className="sf-error" role="alert">
              {t("SHCC_SU_SAVE_FAILED")}
            </p>
          )}
          <Button variation="primary" label={t(primary)} submit isDisabled={state === "saving"} style={{ width: "100%" }} onClick={() => {}} />
          {step.optional && (
            <Button
              variation="link"
              size="medium"
              label={t("SHCC_SU_SKIP")}
              // A logo chosen but not wanted after all is left out; one already saved stays.
              onClick={() => state !== "saving" && onNext({ ...a, logo: logoSrc(me.logoUrl) })}
            />
          )}
        </ButtonBar>
      </form>
    </SetupFrame>
  );
};

/** The page: signed-in partners who have not finished first sign-in. Anyone else goes where they belong. */
const SetupPage = () => {
  const { t } = useConsoleText();
  const { data: me, isLoading, isError } = useMe();
  if (!getToken() || isError) return <Navigate to={ROUTES.SIGN_IN} replace />;
  if (isLoading || !me) {
    return (
      <div className="su sf">
        <main className="sf-main is-loading">
          <Loader loaderText={t("SHCC_SU_LOADING")} />
        </main>
      </div>
    );
  }
  if (!needsSetup(me)) return <Navigate to={ROUTES.MY_HOME} replace />;
  return <SetupSteps me={me} />;
};

export default SetupPage;
