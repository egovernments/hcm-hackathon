/**
 * "Upload a CSV or Excel file" (design prototype Connect.tsx, file): many campaigns at once, one per row. Choosing
 * the file checks it (POST /v1/campaign/_validate, nothing saved) and lists each row; Publish then adds the rows
 * that can be added (POST /v1/campaign/_import, which makes the same checks again).
 */
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Tag } from "@egovernments/digit-ui-components";
import { ROUTES } from "../../config/routes";
import { calendarApi } from "../../services/calendarApi";
import { plainMessage } from "../../services/plainMessage";
import { track, EVENTS } from "../../telemetry";
import AddLayout, { ErrMsg, ErrorToast, focusFirstError } from "./AddLayout";
import { AddIcon } from "./addIcons";
import { authed } from "./session";
import { MINE_KEY, useConsoleText } from "./useConsole";

const MAX_BYTES = 2 * 1024 * 1024;
const ROW_TAG = {
  WOULD_ADD: ["SHCC_AC_ROW_WOULD_ADD", "success"],
  ADDED: ["SHCC_AC_ROW_ADDED", "success"],
  ALREADY_IN_CALENDAR: ["SHCC_AC_ROW_ALREADY", "monochrome"],
  FAILED: ["SHCC_AC_ROW_FAILED", "error"],
};

/** Rows of a checked file that would be added. */
export const wouldAdd = (result) =>
  (result?.results || []).filter((r) => r.action === "WOULD_ADD");

const Rows = ({ rows }) => {
  const { t, n } = useConsoleText();
  return (
    <ul className="ac-rev-list">
      {rows.map((r) => {
        const [key, type] = ROW_TAG[r.action] || ROW_TAG.FAILED;
        return (
          <li key={r.row}>
            <strong>
              {r.campaignName || t("SHCC_AC_ROW_N", { n: r.row })}
            </strong>
            <span>{t("SHCC_AC_ROW_N", { n: r.row })}</span>
            {r.flags > 0 && <span>{n(r.flags, "SHCC_AC_FLAGS")}</span>}
            {(r.errors || []).map((e, i) => (
              <span key={i} className="ac-row-err">
                {plainMessage(e.message) || e.code}
              </span>
            ))}
            <Tag type={type} label={t(key)} />
          </li>
        );
      })}
    </ul>
  );
};

const FileImport = ({ onBack }) => {
  const { t } = useConsoleText();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const input = useRef(null);
  const result = useRef(null);
  const [file, setFile] = useState(null);
  const [checked, setChecked] = useState(null);
  const [state, setState] = useState("idle"); // idle | checking | adding
  const [error, setError] = useState("");
  const [errors, setErrors] = useState({});

  const pick = async (f) => {
    setFile(f || null);
    setChecked(null);
    setError("");
    setErrors({});
    if (!f) return;
    if (f.size > MAX_BYTES) {
      setError(t("SHCC_AC_FILE_TOO_BIG"));
      return;
    }
    setState("checking");
    try {
      const res = await authed((token) =>
        calendarApi.validateCampaignFile(f, token),
      );
      setChecked(res);
      track(EVENTS.CAMPAIGN_FILE_IMPORTED, { outcome: "checked" });
      window.setTimeout(() => result.current?.focus(), 0);
    } catch (e) {
      setError(e?.message || t("SHCC_AC_FILE_FAILED"));
    } finally {
      setState("idle");
    }
  };

  /** Continue asks for a file; once it is checked, Publish adds what can be added. */
  const onContinue = () => {
    let e = {};
    if (!checked) e = { file: ["SHCC_AC_ERR_FILE"] };
    else if (!wouldAdd(checked).length)
      e = { file: ["SHCC_AC_ERR_FILE_NOTHING"] };
    setErrors(e);
    if (Object.keys(e).length) return focusFirstError(e);
    publish();
  };

  const publish = async () => {
    setState("adding");
    setError("");
    try {
      const res = await authed((token) =>
        calendarApi.importCampaignFile(file, token),
      );
      track(EVENTS.CAMPAIGN_FILE_IMPORTED, { outcome: "added" });
      await queryClient.invalidateQueries({ queryKey: MINE_KEY });
      await queryClient.invalidateQueries({ queryKey: ["calendar-campaigns"] });
      await queryClient.invalidateQueries({ queryKey: ["calendar-overlaps"] });
      const added = (res?.results || []).filter((r) => r.action === "ADDED");
      navigate(ROUTES.MY_CAMPAIGNS, {
        state: {
          added:
            added
              .map((r) => r.campaignName)
              .filter(Boolean)
              .join(", ") || file.name,
          addedId: added[0]?.campaignId || null,
        },
      });
    } catch (e) {
      track(EVENTS.CAMPAIGN_FILE_IMPORTED, { outcome: "failed" });
      setError(e?.message || t("SHCC_AC_FILE_FAILED"));
      setState("idle");
    }
  };

  const rows = checked?.results || [];

  return (
    <AddLayout
      screen="file"
      title={t("SHCC_AC_TITLE_FILE")}
      lead={t("SHCC_AC_LEAD_FILE")}
      onBack={onBack}
      primary={
        <Button
          variation="primary"
          size="medium"
          label={t(
            state === "adding"
              ? "SHCC_AC_PUBLISHING"
              : checked
                ? "SHCC_AC_PUBLISH"
                : "SHCC_AC_CONTINUE",
          )}
          onClick={onContinue}
          isDisabled={state !== "idle"}
        />
      }
    >
      <section className="ac-box" aria-labelledby="ac-file-h">
        <h2 id="ac-file-h">{t("SHCC_AC_YOUR_FILE")}</h2>
        <p className="ac-box-lead">
          {t("SHCC_AC_FILE_HINT")}{" "}
          <a className="ac-a" href={calendarApi.importTemplateUrl()} download>
            {t("SHCC_AC_FILE_TEMPLATE")}
          </a>
        </p>
        <div
          className={`ac-drop${errors.file ? " has-error" : ""}`}
          id="ac-file-wrap"
        >
          <span className="ac-drop-ic" aria-hidden="true">
            <AddIcon name="cloudUpload" size={28} />
          </span>
          <p className="ac-drop-text">
            <strong>{file ? file.name : t("SHCC_AC_FILE_NONE")}</strong>
            <span>{t("SHCC_AC_FILE_TYPES")}</span>
          </p>
          {/* A plain file input behind a DIGIT Button: FileUpload calls onUpload again each time its own list
              changes, which would check a file twice. */}
          <input
            ref={input}
            id="ac-file"
            type="file"
            accept=".csv,.xlsx"
            className="ma-sr"
            tabIndex={-1}
            aria-label={t("SHCC_AC_FILE_INPUT")}
            onChange={(e) => {
              const f = e.target.files?.[0];
              // Emptied, so that choosing the same file again after correcting it checks it again.
              e.target.value = "";
              pick(f);
            }}
          />
          <Button
            variation="secondary"
            size="medium"
            icon="FileUpload"
            label={t(file ? "SHCC_AC_FILE_OTHER" : "SHCC_AC_FILE_CHOOSE")}
            onClick={() => input.current?.click()}
            isDisabled={state !== "idle"}
          />
        </div>
        {errors.file && <ErrMsg id="ac-file-error" error={errors.file} />}
        <p
          ref={result}
          tabIndex={-1}
          className={`ac-status${checked ? " is-ok" : ""}`}
          role="status"
        >
          {state === "checking" && t("SHCC_AC_READING", { file: file?.name })}
          {checked &&
            t("SHCC_AC_FILE_FOUND", {
              file: file?.name,
              rows: checked.rows ?? rows.length,
              add: wouldAdd(checked).length,
              already: checked.alreadyInCalendar ?? 0,
              failed: checked.failed ?? 0,
            })}
        </p>
        {error && <ErrorToast title={t("SHCC_AC_FILE_FAILED_TITLE")} text={error} onClose={() => setError("")} />}
      </section>
      {checked && rows.length > 0 && (
        <section className="ac-box" aria-labelledby="ac-rows-h">
          <h2 id="ac-rows-h">{t("SHCC_AC_FILE_ROWS")}</h2>
          <Rows rows={rows} />
        </section>
      )}
    </AddLayout>
  );
};

export default FileImport;
