/**
 * Editing a campaign the partner added (design prototype EditDialog): its details in a form, Cancel and Save
 * Changes. The stored campaign is read first (GET /v1/campaign/{id}) so nothing the form does not show is lost;
 * saving sends it back whole with the reason chosen before (POST /v1/campaign/syncToCalendar).
 */
import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Dropdown, Loader, TextInput } from "@egovernments/digit-ui-components";
import { calendarApi } from "../../services/calendarApi";
import { checkDraft, draftOf, sameDraft, titleCase, toEditDetails } from "./campaignEdit";
import { useModal } from "./ReasonDialog";
import { useAreaCountries, useCampaignTypes, useConsoleText } from "./useConsole";
import { namesOnly } from "../../localization/enDigitLibrary";

/** The fields the form needs, in the order they are shown. */
const FIELDS = ["name", "country", "type", "start", "end"];

const EditDialog = ({ c, onCancel, onSave, busy = false, error = "" }) => {
  const { t } = useConsoleText();
  const uid = useId();
  const ref = useModal();
  const detail = useQuery({ queryKey: ["campaign-detail", c.id], queryFn: () => calendarApi.getCampaign(c.id) });
  const { data: types = [] } = useCampaignTypes();
  const { data: areaCountries = [] } = useAreaCountries();
  const [start, setStart] = useState(null);
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!detail.data || d) return;
    const first = draftOf(detail.data);
    setStart(first);
    setD(first);
  }, [detail.data, d]);
  useEffect(() => {
    if (d) ref.current?.querySelector("input")?.focus();
    // Only once the form is there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(d)]);

  const countries = areaCountries.map((a) => ({ code: a.key, name: a.name }));
  if (d?.country && !countries.some((o) => o.code === d.country)) countries.push({ code: d.country, name: titleCase(d.country) });
  const countryName = (key) => countries.find((o) => o.code === key)?.name || titleCase(key);
  const set = (patch) => {
    setD((x) => ({ ...x, ...patch }));
    setErr("");
  };

  /** Puts keyboard focus on the field the error is about: the first one empty, or End when it is before Start. */
  const focusProblem = (problem) => {
    const k = problem === "SHCC_MY_ERR_END" ? "end" : FIELDS.find((f) => !String(d[f] || "").trim());
    const at = k && document.getElementById(`${uid}-${{ country: "co", type: "ty" }[k] || k}`);
    (at?.matches("input") ? at : at?.parentElement?.querySelector("input"))?.focus();
  };

  const submit = (e) => {
    e?.preventDefault();
    const problem = checkDraft(d);
    if (problem) {
      setErr(t(problem));
      focusProblem(problem);
      return;
    }
    if (sameDraft(d, start)) {
      onCancel();
      return;
    }
    onSave(toEditDetails(detail.data, start, d, countryName), d.name.trim());
  };

  const input = (key, type = "text") => ({
    id: `${uid}-${key}`,
    name: key,
    type,
    value: d[key],
    onChange: (ev) => set({ [key]: ev.target.value }),
  });

  return (
    <dialog
      ref={ref}
      className="rs-dlg ed-dlg"
      aria-labelledby={`${uid}-t`}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      <div className="rs-head">
        <h2 id={`${uid}-t`}>{t("SHCC_MY_EDIT_TITLE", { name: c.name })}</h2>
        <div className="my-x">
          <Button variation="link" size="medium" icon="Close" label="" ariaLabel={t("SHCC_MY_CLOSE")} title={t("SHCC_MY_CLOSE")} onClick={onCancel} />
        </div>
      </div>
      <p className="rs-desc">{t("SHCC_MY_EDIT_LEAD")}</p>
      {detail.isError ? (
        <p className="rs-err" role="alert">
          {t("SHCC_MY_EDIT_LOAD_FAILED")}
        </p>
      ) : !d ? (
        <Loader loaderText={t("SHCC_MY_EDIT_LOADING")} />
      ) : (
        <form className="my-form" onSubmit={submit} noValidate>
          {(err || error) && (
            <p className="rs-err" role="alert">
              {err || error}
            </p>
          )}
          <label htmlFor={`${uid}-name`}>{t("SHCC_MY_FIELD_NAME")}</label>
          <TextInput {...input("name")} maxlength={512} />
          <div className="my-two">
            <div>
              <label id={`${uid}-co`}>{t("SHCC_MY_FIELD_COUNTRY")}</label>
              <Dropdown
                option={countries}
                optionKey="name"
                selected={countries.find((o) => o.code === d.country)}
                select={(o) => set({ country: o.code })}
                isSearchable
                ariaLabel={t("SHCC_MY_FIELD_COUNTRY")}
                t={namesOnly(t)}
              />
            </div>
            <div>
              <label id={`${uid}-ty`}>{t("SHCC_MY_FIELD_TYPE")}</label>
              <Dropdown
                option={types}
                optionKey="name"
                selected={types.find((o) => o.code === d.type)}
                select={(o) => set({ type: o.code })}
                isSearchable
                ariaLabel={t("SHCC_MY_FIELD_TYPE")}
                t={namesOnly(t)}
              />
            </div>
          </div>
          <div className="my-two">
            <div>
              <label htmlFor={`${uid}-start`}>{t("SHCC_MY_FIELD_START")}</label>
              <TextInput {...input("start", "date")} />
            </div>
            <div>
              <label htmlFor={`${uid}-end`}>{t("SHCC_MY_FIELD_END")}</label>
              <TextInput {...input("end", "date")} min={d.start || undefined} />
            </div>
          </div>
          <label htmlFor={`${uid}-places`}>{t("SHCC_MY_FIELD_PLACES")}</label>
          <TextInput {...input("places")} aria-describedby={`${uid}-ph`} />
          <p className="my-hint" id={`${uid}-ph`}>
            {t("SHCC_MY_PLACES_HINT")}
          </p>
          <div className="rs-acts">
            <Button label={t("SHCC_MY_CANCEL")} variation="secondary" size="medium" style={{ width: "100%" }} onClick={onCancel} />
            <Button
              label={t(busy ? "SHCC_MY_SAVING" : "SHCC_MY_SAVE")}
              variation="primary"
              size="medium"
              style={{ width: "100%" }}
              isDisabled={busy}
              onClick={() => submit()}
            />
          </div>
        </form>
      )}
    </dialog>
  );
};

export default EditDialog;
