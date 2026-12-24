/**
 * The frame of every Add Campaign screen (design prototype Connect.tsx): the breadcrumb, one white card with the
 * stepper (adding manually), the heading and the lead, the form, and at the card's bottom Back on the
 * left and the main action on the right; an optional summary sits beside the card. Each new screen moves focus to
 * its heading.
 */
import { useCallback, useEffect, useRef } from "react";
import { BreadCrumb, Button, Toast } from "@egovernments/digit-ui-components";
import ButtonBar from "../../components/ButtonBar";
import { ROUTES } from "../../config/routes";
import { useConsoleText } from "./useConsole";
import "./add.css";

/** Shows the errors' first field: its input, button or select gets focus. */
export const focusFirstError = (errors) => {
  const first = Object.keys(errors)[0];
  if (!first) return;
  window.setTimeout(() => {
    const wrap = document.getElementById(`ac-${first}-wrap`);
    const el =
      wrap?.querySelector(
        "input:not([type=hidden]):not([disabled]), select, button, [tabindex='0']",
      ) || document.getElementById(`ac-${first}`);
    el?.focus?.();
  }, 0);
};

/**
 * A labelled question: label (tied to the input by id when `labelFor`), a line of help, the control, its error.
 * A question that must be answered has a red asterisk (screen readers hear "required"); others say "(optional)".
 * `plain`: neither, for a question that is only another way to answer the one next to it.
 */
export const Field = ({
  id,
  label,
  desc,
  optional,
  plain,
  error,
  labelFor = true,
  children,
}) => {
  const { t } = useConsoleText();
  const text = (
    <>
      {label}
      {optional ? (
        <span className="ac-opt"> {t("SHCC_AC_OPTIONAL")}</span>
      ) : plain ? null : (
        <>
          <span className="ac-req" aria-hidden="true">
            {" *"}
          </span>
          <span className="ma-sr"> {t("SHCC_AC_REQUIRED")}</span>
        </>
      )}
    </>
  );
  return (
    <div
      className={`ac-field${error ? " has-error" : ""}`}
      id={`ac-${id}-wrap`}
    >
      {labelFor ? (
        <label className="ac-label" htmlFor={`ac-${id}`}>
          {text}
        </label>
      ) : (
        <span className="ac-label" id={`ac-${id}-label`}>
          {text}
        </span>
      )}
      {desc && <p className="ac-desc">{desc}</p>}
      {children}
      {error && <ErrMsg id={`ac-${id}-error`} error={error} />}
    </div>
  );
};

/**
 * An error that belongs to no one field (adding failed, a file could not be read): a red DIGIT Toast for about
 * 6 seconds, as in the prototype. Errors of a field stay under that field.
 */
export const ErrorToast = ({ title, text, onClose }) => {
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  }, [onClose]);
  // DIGIT's Toast restarts its timer when onClose changes, so it gets one stable function.
  const close = useCallback(() => latest.current?.(), []);
  return <Toast type="error" label={`${title}. ${text}`} transitionTime={6000} onClose={close} />;
};

/** One error line ([messageKey, values]) with the error mark, as in the prototype. */
export const ErrMsg = ({ id, error }) => {
  const { t } = useConsoleText();
  return (
    <p className="ac-err" id={id} role="alert">
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
      >
        <path
          fill="currentColor"
          d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"
        />
      </svg>
      {t(error[0], error[1])}
    </p>
  );
};

const AddLayout = ({
  screen,
  title,
  lead,
  stepper,
  aside,
  children,
  onBack,
  primary,
  guest = false, // not signed in yet: no console to link to
}) => {
  const { t } = useConsoleText();
  const heading = useRef(null);

  useEffect(() => {
    heading.current?.focus();
    if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
  }, [screen]);

  const crumbs = [
    {
      internalLink: guest ? ROUTES.HOME : ROUTES.MY_HOME,
      content: t("SHCC_AC_CRUMB_HOME"),
      show: true,
    },
    {
      internalLink: ROUTES.MY_CAMPAIGNS,
      content: t("SHCC_AC_CRUMB_MINE"),
      show: !guest,
    },
    { content: t("SHCC_AC_CRUMB_ADD"), show: true },
  ];

  return (
    <div className="ac-page">
      <div className="ac-top">
        <BreadCrumb crumbs={crumbs} />
      </div>
      <div className={`ac-layout${aside ? " has-side" : ""}`}>
        <section className="ac-card" aria-labelledby="ac-h">
          {stepper}
          <h1 id="ac-h" ref={heading} tabIndex={-1}>
            {title}
          </h1>
          {lead && <p className="ac-lead">{lead}</p>}
          <form
            noValidate
            className="ac-form"
            onSubmit={(e) => e.preventDefault()}
          >
            {children}
          </form>
          <ButtonBar className="ac-bar">
            <Button
              variation="secondary"
              size="medium"
              icon="ArrowBack"
              label={t("SHCC_AC_BACK")}
              onClick={onBack}
            />
            <div className="ac-bar-end">{primary}</div>
          </ButtonBar>
        </section>
        {aside}
      </div>
    </div>
  );
};

export default AddLayout;
