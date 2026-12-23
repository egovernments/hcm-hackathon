/**
 * Many campaigns from a .csv or .xlsx (design prototype "Upload a CSV or Excel file"). Picking the file checks it
 * (POST /v1/campaign/_validate, nothing saved) and shows each row's result; then the partner adds it
 * (POST /v1/campaign/_import), which makes the same checks again.
 */
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ROUTES } from "../../config/routes";
import { calendarApi } from "../../services/calendarApi";
import { track, EVENTS } from "../../telemetry";
import {
  Button,
  Card,
  CardText,
  ErrorMessage,
  Footer,
  Loader,
  TableBody,
  TableCell,
  TableHeader,
  TableMain,
  TableRow,
  Tag,
} from "@egovernments/digit-ui-components";
import { Icon } from "./icons";
import { authed } from "./session";
import { MINE_KEY, useConsoleText } from "./useConsole";

const MAX_BYTES = 2 * 1024 * 1024;
const ACTION_KEY = {
  WOULD_ADD: "SHCC_CS_ROW_WOULD_ADD",
  ADDED: "SHCC_CS_ROW_ADDED",
  ALREADY_IN_CALENDAR: "SHCC_CS_ROW_ALREADY",
  FAILED: "SHCC_CS_ROW_FAILED",
};

export const wouldAdd = (result) => (result?.results || []).filter((r) => r.action === "WOULD_ADD").length;

const TAG_TYPE = { WOULD_ADD: "success", ADDED: "success", ALREADY_IN_CALENDAR: "monochrome" };

const Rows = ({ result }) => {
  const { t } = useConsoleText();
  return (
    <div className="cs-table-wrap">
      <TableMain className="cs-table">
        <TableHeader>
          <TableRow>
            <TableCell isHeader>{t("SHCC_CS_ROW")}</TableCell>
            <TableCell isHeader>{t("SHCC_CS_FIELD_NAME")}</TableCell>
            <TableCell isHeader>{t("SHCC_CS_RESULT")}</TableCell>
          </TableRow>
        </TableHeader>
        <TableBody>
          {(result.results || []).map((r) => (
            <TableRow key={r.row} className={r.action === "FAILED" ? "is-failed" : undefined}>
              <TableCell columnType="custom" cellData={r.row} />
              <TableCell columnType="custom" cellData={r.campaignName || "—"} />
              <TableCell
                columnType="custom"
                cellData={
                  <>
                    <Tag className="cs-row-st" type={TAG_TYPE[r.action] || "error"} label={t(ACTION_KEY[r.action] || "SHCC_CS_ROW_FAILED")} />
                    {r.flags > 0 && <span className="cs-t-sub">{t("SHCC_CS_ROW_FLAGS", { count: r.flags })}</span>}
                    {(r.errors || []).map((e, i) => (
                      <span key={i} className="cs-t-sub cs-t-err">
                        {e.message || e.code}
                      </span>
                    ))}
                  </>
                }
              />
            </TableRow>
          ))}
        </TableBody>
      </TableMain>
    </div>
  );
};

const FileImport = ({ onBack }) => {
  const { t } = useConsoleText();
  const queryClient = useQueryClient();
  const input = useRef(null);
  const [file, setFile] = useState(null);
  const [checked, setChecked] = useState(null);
  const [added, setAdded] = useState(null);
  const [state, setState] = useState("idle"); // idle | checking | adding
  const [error, setError] = useState("");

  const pick = async (f) => {
    setFile(f || null);
    setChecked(null);
    setAdded(null);
    setError("");
    if (!f) return;
    if (f.size > MAX_BYTES) {
      setError(t("SHCC_CS_FILE_TOO_BIG"));
      return;
    }
    setState("checking");
    try {
      const res = await authed((token) => calendarApi.validateCampaignFile(f, token));
      setChecked(res);
      track(EVENTS.CAMPAIGN_FILE_IMPORTED, { outcome: "checked" });
    } catch (e) {
      setError(e?.message || t("SHCC_CS_FILE_FAILED"));
    } finally {
      setState("idle");
    }
  };

  const addAll = async () => {
    setState("adding");
    setError("");
    try {
      const res = await authed((token) => calendarApi.importCampaignFile(file, token));
      setAdded(res);
      track(EVENTS.CAMPAIGN_FILE_IMPORTED, { outcome: "added" });
      await queryClient.invalidateQueries({ queryKey: MINE_KEY });
      await queryClient.invalidateQueries({ queryKey: ["calendar-campaigns"] });
      await queryClient.invalidateQueries({ queryKey: ["calendar-overlaps"] });
    } catch (e) {
      track(EVENTS.CAMPAIGN_FILE_IMPORTED, { outcome: "failed" });
      setError(e?.message || t("SHCC_CS_FILE_FAILED"));
    } finally {
      setState("idle");
    }
  };

  const count = wouldAdd(checked);

  return (
    <div className="cs-add">
      <h1 tabIndex={-1}>{t("SHCC_CS_FILE_TITLE")}</h1>
      <CardText className="cs-lead">{t("SHCC_CS_FILE_LEAD")}</CardText>

      <Card className="cs-box cs-step" role="region" aria-labelledby="cs-file-h">
        <h2 id="cs-file-h">{t("SHCC_CS_FILE_YOURS")}</h2>
        <p className="cs-hint">
          {t("SHCC_CS_FILE_HINT")}{" "}
          <a className="cs-link" href={calendarApi.importTemplateUrl()} download>
            <Icon name="download" size={16} />
            {t("SHCC_CS_FILE_TEMPLATE")}
          </a>
        </p>
        <div className="cs-file">
          <Icon name="upload" size={24} />
          <strong>{file ? file.name : t("SHCC_CS_FILE_NONE")}</strong>
          {/* A plain file input behind a DIGIT Button: FileUpload calls onUpload again each time its own list
              changes, which would check (and could add) a file twice. */}
          <input
            ref={input}
            id="cs-file-in"
            type="file"
            accept=".csv,.xlsx"
            className="cs-sr"
            aria-label={t("SHCC_CS_FILE_INPUT")}
            onChange={(e) => {
              const f = e.target.files?.[0];
              // Emptied, so that choosing the same file again after correcting it checks it again.
              e.target.value = "";
              pick(f);
            }}
          />
          <Button
            variation="secondary"
            icon="FileUpload"
            label={t(file ? "SHCC_CS_FILE_OTHER" : "SHCC_CS_FILE_CHOOSE")}
            onClick={() => input.current?.click()}
            isDisabled={state !== "idle"}
          />
        </div>
        {state === "checking" && <Loader loaderText={t("SHCC_CS_FILE_CHECKING")} />}
        {error && <ErrorMessage message={error} showIcon />}
      </Card>

      {checked && !added && (
        <Card className="cs-box cs-step" role="region" aria-labelledby="cs-check-h">
          <h2 id="cs-check-h">{t("SHCC_CS_FILE_CHECKED")}</h2>
          <p role="status">
            {t("SHCC_CS_FILE_SUMMARY", { rows: checked.rows ?? 0, add: count, already: checked.alreadyInCalendar ?? 0, failed: checked.failed ?? 0 })}
          </p>
          <Rows result={checked} />
        </Card>
      )}

      {added && (
        <Card className="cs-box cs-step" role="region" aria-labelledby="cs-added-h">
          <h2 id="cs-added-h">{t("SHCC_CS_FILE_DONE")}</h2>
          <p role="status">
            {t("SHCC_CS_FILE_DONE_SUMMARY", { added: added.added ?? 0, already: added.alreadyInCalendar ?? 0, failed: added.failed ?? 0 })}
          </p>
          <Rows result={added} />
          <Link className="cs-btn-primary" to={ROUTES.MY_CAMPAIGNS}>
            {t("SHCC_CS_GO_TO_MINE")}
          </Link>
        </Card>
      )}

      <Footer
        className="cs-footer"
        actionFields={[
          <Button key="back" variation="secondary" icon="ArrowBack" label={t("SHCC_CS_BACK")} onClick={onBack} />,
          checked && !added && (
            <Button
              key="add"
              variation="primary"
              label={state === "adding" ? t("SHCC_CS_FILE_ADDING") : t("SHCC_CS_FILE_ADD", { count })}
              onClick={addAll}
              isDisabled={!count || state !== "idle"}
            />
          ),
        ].filter(Boolean)}
      />
    </div>
  );
};

export default FileImport;
