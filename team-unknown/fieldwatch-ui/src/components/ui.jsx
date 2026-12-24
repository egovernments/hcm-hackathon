// Small UI primitives in the DIGIT console style. Props follow
// @egovernments/digit-ui-components where they overlap (label, variation,
// onClick), so these can be swapped for the library once the app is
// registered inside the console.

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { SEVERITY, STATUS } from "../utils/constants.js";
import { ApiError, notBuilt } from "../services/errors.js";

export function Button({ label, variation = "secondary", size, type = "button", children, className = "", ...rest }) {
  const cls = ["fw-btn", variation === "primary" && "primary", variation === "link" && "link", size === "small" && "small", className].filter(Boolean).join(" ");
  return (
    <button type={type} className={cls} {...rest}>
      {label ?? children}
    </button>
  );
}

export const Card = ({ className = "", children, ...rest }) => (
  <section className={`fw-card ${className}`} {...rest}>
    {children}
  </section>
);

export function SeverityTag({ severity }) {
  const s = SEVERITY[severity] || { label: severity, icon: "●" };
  return (
    <span className={`fw-tag fw-sev ${severity}`}>
      <i aria-hidden="true">{s.icon}</i>
      {s.label}
    </span>
  );
}

export function StatusTag({ status }) {
  return <span className={`fw-tag fw-status ${status}`}>{STATUS[status]?.label || status}</span>;
}

/**
 * The one label for anything AI made: "AI Generated".
 * Show the rule's own words beside it; a person decides.
 */
export const AiTag = ({ suffix = "", title = "Made by AI. It decides nothing: a person does." }) => (
  <span className="fw-tag ai" title={title}>
    AI Generated{suffix}
  </span>
);

export const Loader = ({ label = "Loading" }) => (
  <div className="fw-loader" role="status">
    {label}…
  </div>
);

export function Notice({ tone = "info", title, children }) {
  return (
    <div className={`fw-notice ${tone}`} role={tone === "error" ? "alert" : undefined}>
      {title && <b>{title}</b>}
      {children}
    </div>
  );
}

/** A friendly message for a failed query. 404 never hints that the record exists. */
export function ErrorState({ error, onRetry }) {
  if (notBuilt(error)) {
    return <Notice tone="info" title="Not built yet">The FieldWatch engine does not answer this yet.</Notice>;
  }
  const notFound = error instanceof ApiError && error.status === 404;
  return (
    <Notice tone={notFound ? "info" : "error"} title={notFound ? "Not found" : "Something went wrong"}>
      <p>{notFound ? "There is nothing here for you. It may not exist, or it is outside your areas." : error?.message || "Please try again."}</p>
      {!notFound && onRetry && <Button size="small" label="Try again" onClick={onRetry} />}
    </Notice>
  );
}

/** The * after the name of a field that must be filled. A screen reader says "required" instead. */
export const Required = () => (
  <>
    <span className="fw-required" aria-hidden="true"> *</span>
    <span className="fw-sr"> (required)</span>
  </>
);

/**
 * Label, hint and error around one control. `children` gets the control's id.
 * `warning` ({ title, text, ai }) is advice that does not block saving; `ai` when Claude wrote it.
 */
export function Field({ label, hint, error, warning, required, children }) {
  const id = useId();
  return (
    <div className={`fw-field ${error ? "invalid" : ""}`}>
      <label htmlFor={id}>
        {label}
        {required && <Required />}
      </label>
      {hint && <span className="hint" id={`${id}-hint`}>{hint}</span>}
      {error && <span className="error-text" id={`${id}-err`}>{error}</span>}
      {warning && !error && (
        <span className="warn-text" id={`${id}-warn`}>
          <b>{warning.title}.</b> {warning.text}
          {warning.ai && <> <AiTag title="Claude checked this comment and can be wrong. You decide." /></>}
        </span>
      )}
      {children({
        id,
        "aria-describedby": [hint && `${id}-hint`, error && `${id}-err`, warning && !error && `${id}-warn`].filter(Boolean).join(" ") || undefined,
        "aria-invalid": !!error,
      })}
    </div>
  );
}

/** Radio choices. `extra` ({ title, options, loading }) is a second set below the others, made by AI. detail: { text, ai, foot } about the chosen one is shown under the list, tinted when `ai`. */
export function Choices({ legend, name, options, value, onChange, error, required, hint, detail, extra }) {
  const id = useId();
  const list = (of) => (
    <div className="fw-choices">
      {Object.entries(of).map(([code, label]) => (
        <label className="fw-choice" key={code}>
          <input type="radio" name={name} value={code} checked={value === code} onChange={() => onChange(code)} />
          {label}
        </label>
      ))}
    </div>
  );
  return (
    <fieldset className={`fw-field ${error ? "invalid" : ""}`} aria-describedby={error ? `${id}-err` : undefined}>
      <legend>
        {legend}
        {required && <Required />}
      </legend>
      {hint && <span className="hint">{hint}</span>}
      {error && <span className="error-text" id={`${id}-err`}>{error}</span>}
      {list(options)}
      {extra && (
        <div className="fw-choices-ai" role="group" aria-labelledby={`${id}-ai`} aria-busy={!!extra.loading}>
          <p id={`${id}-ai`}>{extra.title} <AiTag title="Written by Claude from the rule and the flag's numbers. Nobody has checked them. You decide." /></p>
          {extra.loading ? <p className="wait" role="status">{extra.loading}</p> : list(extra.options)}
        </div>
      )}
      <div role="status">
        {detail?.text && (
          <div className={`fw-choice-detail ${detail.ai ? "ai" : ""}`}>
            <p>{detail.text}</p>
            {detail.foot && <p className="fw-small fw-muted">{detail.foot}</p>}
          </div>
        )}
      </div>
    </fieldset>
  );
}

/** Accessible dialog: traps focus loosely, closes on Escape, returns focus on close. */
export function Modal({ title, description, onClose, children, footer }) {
  const ref = useRef(null);
  const titleId = useId();
  // Callers pass inline callbacks; keep the latest in a ref so focus moves
  // only when the dialog opens, not on every re-render (live updates).
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const first = ref.current?.querySelector("input, select, textarea, button");
    first?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, []);
  return (
    <div className="fw-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="fw-modal" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
        <div className="fw-modal-head">
          <h2 id={titleId}>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        <div className="fw-modal-body">{children}</div>
        {footer && <div className="fw-modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ toasts

const ToastContext = createContext(() => {});

/** A filled white disc with the sign cut out: tick, "!" or "i". */
const TOAST_SIGN = {
  success: "M7 12.4l3.4 3.4L17.2 9",
  error: "M12 6.5v7M12 17v.01",
  info: "M12 11v6.5M12 7v.01",
};

const ToastIcon = ({ tone }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="10" />
    <path d={TOAST_SIGN[tone] || TOAST_SIGN.info} />
  </svg>
);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const close = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const show = useCallback((message, tone = "info") => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, message, tone }]);
    setTimeout(() => close(id), tone === "error" ? 7000 : 4000);
  }, [close]);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="fw-toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`fw-toast ${t.tone}`}>
            <ToastIcon tone={t.tone} />
            <span>{t.message}</span>
            <button type="button" aria-label="Close message" onClick={() => close(t.id)}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 5l14 14M19 5L5 19" />
              </svg>
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
