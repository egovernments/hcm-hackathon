/**
 * "Why are you changing / deleting this campaign?" (design prototype ReasonDialog): one answer is needed, and
 * "I do not wish to answer" is one of them. Delivering it together with another campaign asks one more question.
 * Before a delete, a warning says what happens. A native modal <dialog>, as in the prototype: Escape cancels.
 */
import { useEffect, useId, useRef, useState } from "react";
import { AlertCard, Button } from "@egovernments/digit-ui-components";
import { NO_ANSWER, reasonText, REASONS, TOGETHER } from "./campaignEdit";
import { useConsoleText } from "./useConsole";

/** Opens a <dialog> as a modal where the browser can; elsewhere (tests) just shows it. */
export const useModal = () => {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || el.open) return;
    if (typeof el.showModal === "function") el.showModal();
    else el.setAttribute("open", "");
  }, []);
  return ref;
};

/** "… follow {{name}} understand …" with the name in bold, whatever the language puts around it. */
export const WithName = ({ text, name }) => {
  const [before, after] = text.split("\u0000");
  if (after === undefined) return text;
  return (
    <>
      {before}
      <strong>{name}</strong>
      {after}
    </>
  );
};

const ReasonDialog = ({ mode, name, busy = false, error = "", onCancel, onContinue }) => {
  const { t } = useConsoleText();
  const uid = useId();
  const ref = useModal();
  const [pick, setPick] = useState("");
  const [found, setFound] = useState("");
  const [err, setErr] = useState("");
  const [foundErr, setFoundErr] = useState("");
  const del = mode === "delete";
  const together = pick === TOGETHER;

  useEffect(() => {
    ref.current?.querySelector("input")?.focus();
  }, [ref]);

  const go = () => {
    if (!pick) {
      setErr(t("SHCC_MY_ERR_REASON"));
      ref.current?.querySelector("input")?.focus();
      return;
    }
    if (together && !found) {
      setFoundErr(t("SHCC_MY_ERR_FOUND"));
      ref.current?.querySelector(`input[name="${uid}-f"]`)?.focus();
      return;
    }
    onContinue(pick === NO_ANSWER ? "" : reasonText(pick, found, t));
  };

  return (
    <dialog
      ref={ref}
      className="rs-dlg"
      aria-labelledby={`${uid}-t`}
      aria-describedby={`${uid}-d`}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      <div className="rs-head">
        <h2 id={`${uid}-t`}>{t(del ? "SHCC_MY_WHY_DELETE" : "SHCC_MY_WHY_EDIT")}</h2>
        <div className="my-x">
          <Button variation="link" size="medium" icon="Close" label="" ariaLabel={t("SHCC_MY_CLOSE")} title={t("SHCC_MY_CLOSE")} onClick={onCancel} />
        </div>
      </div>
      <p className="rs-desc" id={`${uid}-d`}>
        <WithName text={t("SHCC_MY_WHY_LEAD", { name: "\u0000" })} name={name} />
      </p>
      {del && (
        <div className="rs-alert">
          <AlertCard variant="warning" label={t("SHCC_MY_BEFORE_DELETE")} text={t("SHCC_MY_BEFORE_DELETE_TEXT", { name })} />
        </div>
      )}
      <div className="rs-box">
        <fieldset className="rs-opts" aria-invalid={err ? true : undefined} aria-describedby={err ? `${uid}-e` : undefined}>
          <legend className="my-sr">{t(del ? "SHCC_MY_WHY_DELETE_LEGEND" : "SHCC_MY_WHY_EDIT_LEGEND")}</legend>
          {REASONS.map((r) => (
            <label key={r} className={`rs-opt${pick === r ? " is-on" : ""}`}>
              <input
                type="radio"
                name={`${uid}-r`}
                value={r}
                checked={pick === r}
                onChange={() => {
                  setPick(r);
                  setErr("");
                  setFound("");
                  setFoundErr("");
                }}
              />
              <span>{t(r)}</span>
            </label>
          ))}
        </fieldset>
        {err && (
          <p className="rs-err" id={`${uid}-e`} role="alert">
            {err}
          </p>
        )}
        {together && (
          <fieldset className="rs-follow" aria-invalid={foundErr ? true : undefined} aria-describedby={foundErr ? `${uid}-fe` : undefined}>
            <legend>{t("SHCC_MY_FOUND_QUESTION")}</legend>
            <div className="rs-yn">
              {["yes", "no"].map((v) => (
                <label key={v} className={`rs-opt${found === v ? " is-on" : ""}`}>
                  <input
                    type="radio"
                    name={`${uid}-f`}
                    value={v}
                    checked={found === v}
                    onChange={() => {
                      setFound(v);
                      setFoundErr("");
                    }}
                  />
                  <span>{t(v === "yes" ? "SHCC_MY_YES" : "SHCC_MY_NO")}</span>
                </label>
              ))}
            </div>
            {foundErr && (
              <p className="rs-err" id={`${uid}-fe`} role="alert">
                {foundErr}
              </p>
            )}
          </fieldset>
        )}
      </div>
      {error && (
        <p className="rs-err" role="alert">
          {error}
        </p>
      )}
      <div className="rs-acts">
        <Button label={t("SHCC_MY_CANCEL")} variation="secondary" size="medium" style={{ width: "100%" }} onClick={onCancel} />
        <Button
          label={t(del ? (busy ? "SHCC_MY_DELETING" : "SHCC_MY_DELETE_CAMPAIGN") : "SHCC_MY_CONTINUE")}
          variation="primary"
          size="medium"
          style={{ width: "100%" }}
          isDisabled={busy}
          onClick={go}
        />
      </div>
    </dialog>
  );
};

export default ReasonDialog;
