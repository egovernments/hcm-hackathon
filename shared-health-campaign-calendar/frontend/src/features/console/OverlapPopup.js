/**
 * The overlap popup (design prototype MatchAlert): campaigns already on the calendar on the same days, from the
 * service's check (POST /v1/clash/_check, nothing saved). A side-by-side table with a Result per row, then what
 * the partner can do; "View Their Campaign" opens the other campaign's details in a popup of their own. The cross
 * closes either popup to go back and edit; "Skip and Add My Campaign" adds it. "Find Free Dates" asks for the nearest
 * days with no overlap and puts the ones picked in the form.
 * The prototype's "Send a Message" step is left out: the calendar service has no way to send one yet.
 */
import { useEffect, useRef, useState } from "react";
import {
  AlertCard,
  Button,
  PopUp,
  Tag,
  Toggle,
} from "@egovernments/digit-ui-components";
import { fmtRange, toDay } from "../calendar-view/dates";
import { placesOf } from "../calendar-view/places";
import { diseaseGroupOf, typeOf } from "./addCampaign";
import { useConsoleText } from "./useConsole";

const range = (s, e) => (s !== null && e !== null ? fmtRange(s, e) : "—");
// The prototype's popup width, through PopUp's own style prop; a phone keeps 16px on each side.
const POPUP_SIZE = { width: "min(760px, calc(100vw - 32px))", maxWidth: "calc(100vw - 32px)" };
const STAGE = {
  PLANNED: "SHCC_AC_STAGE_PLANNED",
  CONFIRMED: "SHCC_AC_STAGE_CONFIRMED",
  ONGOING: "SHCC_AC_STAGE_ONGOING",
};

/** The names of shared places ("Lucknow, Sitapur +3 more"); "" when the service has none. */
const placeNames = (keys, most, t) => {
  const { groups, more } = placesOf(keys || [], most);
  const names = groups.flatMap((g) => g.names).join(", ");
  return more ? `${names} ${t("SHCC_PLUS_MORE", { count: more })}` : names;
};

/** The nearest days with no overlap, looked for when asked. find() gives { before, after }; onDates takes one. */
const FreeDates = ({ find, onDates }) => {
  const { t } = useConsoleText();
  const [state, setState] = useState("idle"); // idle | looking | failed | done
  const [found, setFound] = useState([]);
  const look = async () => {
    setState("looking");
    try {
      const { before, after } = await find();
      setFound([before, after].filter(Boolean));
      setState("done");
    } catch {
      setState("failed");
    }
  };
  return (
    <div className="ma-free">
      <h3>{t("SHCC_AC_OV_FREE_TITLE")}</h3>
      <div aria-live="polite">
        {state === "looking" && <p>{t("SHCC_AC_OV_FREE_LOOKING")}</p>}
        {state === "failed" && <p>{t("SHCC_AC_OV_FREE_FAILED")}</p>}
        {state === "done" && !found.length && <p>{t("SHCC_AC_OV_FREE_NONE")}</p>}
        {state === "done" && found.length > 0 && <p>{t("SHCC_AC_OV_FREE_PICK")}</p>}
      </div>
      {(state === "idle" || state === "failed") && (
        <Button variation="secondary" size="medium" label={t("SHCC_AC_OV_FREE_FIND")} onClick={look} />
      )}
      {state === "done" &&
        found.map((x) => (
          <Button
            key={x.start}
            variation="secondary"
            size="medium"
            label={range(toDay(x.start), toDay(x.end))}
            onClick={() => onDates(x)}
          />
        ))}
    </div>
  );
};

/** From 95% the campaign may already be on the calendar; else how many run at the same time. */
export const headingOf = (results) => {
  if ((results[0]?.matchScore ?? 0) >= 95) return ["SHCC_AC_OV_TITLE_TWICE"];
  return results.length > 1
    ? ["SHCC_AC_OV_TITLE_SEVERAL", { count: results.length }]
    : ["SHCC_AC_OV_TITLE_SINGLE"];
};

/**
 * mine: { name, disease (group code), type (code), start, end (YYYY-MM-DD), boundaries (count), country (name) }.
 */
const OverlapPopup = ({ results, mine, busy, onEdit, onPublish, findDates, onDates }) => {
  const { t, n } = useConsoleText();
  const [at, setAt] = useState(0);
  const [pane, setPane] = useState("compare"); // compare | view
  const box = useRef(null);
  useEffect(() => box.current?.focus(), [pane]);

  const twice = (results[0]?.matchScore ?? 0) >= 95;
  const r = results[Math.min(at, results.length - 1)];
  const o = r.otherCampaign || {};
  const match = r.match || {};
  const shared = r.sharedBoundaryCount ?? match.sharedAreas ?? 0;
  const days = match.sharedDays ?? r.overlaps?.[0]?.days ?? 0;
  // The type as the calendar counts it: HCM sends its own project type ("MR-DN"), which the check has matched to one.
  const theirCode = match.campaignTypes?.[o.id] || o.projectType;
  const theirType = typeOf(theirCode);
  const theirName =
    theirType?.name ||
    o.campaignName ||
    o.campaignNumber ||
    t("SHCC_AC_OV_A_CAMPAIGN");
  const theirOrg = o.organisationName || t("SHCC_AC_OV_AN_ORGANISATION");
  const theirGroup = diseaseGroupOf(theirType?.disease);
  const mineGroup = diseaseGroupOf(mine.disease);
  const mineRange = range(toDay(mine.start), toDay(mine.end));
  const theirRange = range(toDay(o.startDate), toDay(o.endDate));
  const [headKey, headValues] = headingOf(results);
  const heading = t(headKey, headValues);
  const message = t(
    twice
      ? "SHCC_AC_OV_LEAD_TWICE"
      : shared
        ? "SHCC_AC_OV_LEAD_SHARED"
        : "SHCC_AC_OV_LEAD",
    { country: mine.country },
  );

  // res: same | part | diff, shown in the Result column as Match, part the same, or Different.
  const rows = [
    {
      label: "SHCC_AC_OV_CAMPAIGN",
      mine: mine.name,
      theirs: theirName,
      res: theirCode && theirCode === mine.type ? "same" : "diff",
    },
    {
      label: "SHCC_AC_OV_DISEASE",
      mine: mineGroup ? t(mineGroup.labelKey) : "—",
      theirs: theirGroup ? t(theirGroup.labelKey) : "—",
      res:
        theirGroup && mineGroup && theirGroup.code === mineGroup.code
          ? "same"
          : "diff",
    },
    {
      label: "SHCC_AC_OV_DATES",
      mine: mineRange,
      theirs: theirRange,
      res: mineRange === theirRange ? "same" : days ? "part" : "diff",
      part: days ? n(days, "SHCC_AC_OV_DAYS_SAME") : "",
    },
    {
      label: "SHCC_AC_OV_BOUNDARIES",
      mine: n(mine.boundaries, "SHCC_AC_N_BOUNDARIES"),
      // The check says how many boundaries are shared, not how many the other campaign has.
      theirs: shared
        ? placeNames(r.sharedBoundaries, 3, t) || n(shared, "SHCC_AC_OV_IN_COMMON")
        : t("SHCC_AC_OV_NONE_IN_COMMON"),
      res: shared ? "part" : "diff",
      part: shared ? n(shared, "SHCC_AC_OV_BOUNDARIES_SAME") : "",
    },
  ];
  const result = (row) =>
    row.res === "same" ? (
      <Tag
        label={t("SHCC_AC_OV_MATCH_TAG")}
        type="error"
        showIcon={false}
        stroke
      />
    ) : row.res === "part" ? (
      <Tag label={row.part} type="warning" showIcon={false} stroke />
    ) : (
      <Tag
        label={t("SHCC_AC_OV_DIFFERENT_TAG")}
        type="success"
        showIcon={false}
        stroke
      />
    );
  const todo = twice
    ? [
        t("SHCC_AC_OV_TWICE_CHECK", { org: theirOrg }),
        t("SHCC_AC_OV_TWICE_BACK"),
      ]
    : shared
      ? match.suggestion || []
      : [];

  const skip = (
    <Button
      key="pub"
      variation="secondary"
      label={t("SHCC_AC_ADD_ANYWAY")}
      onClick={onPublish}
      isDisabled={busy}
    />
  );

  // Their campaign is a popup of its own: the alert closes, the draft stays as it is.
  if (pane === "view") {
    const sideHeading = t("SHCC_AC_OV_THEIR_CAMPAIGN");
    return (
      <PopUp
        className="ma-side"
        heading={sideHeading}
        description={t("SHCC_AC_OV_THEIR_LEAD", { org: theirOrg })}
        style={POPUP_SIZE}
        onClose={onEdit}
        onOverlayClick={onEdit}
        footerChildren={[skip]}
      >
        <div
          className="ma"
          role="dialog"
          aria-modal="true"
          aria-label={sideHeading}
          ref={box}
          tabIndex={-1}
        >
          <div className="ma-them">
            <div className="ma-them-head">
              <strong>{o.campaignName || theirName}</strong>
              <span>{theirOrg}</span>
            </div>
            <dl className="ma-dl">
              <div>
                <dt>{t("SHCC_AC_OV_DISEASE")}</dt>
                <dd>{theirGroup ? t(theirGroup.labelKey) : "—"}</dd>
              </div>
              <div>
                <dt>{t("SHCC_AC_OV_DELIVERED")}</dt>
                <dd>{theirType?.name || "—"}</dd>
              </div>
              <div>
                <dt>{t("SHCC_AC_OV_DATES")}</dt>
                <dd>{theirRange}</dd>
              </div>
              <div>
                <dt>{t("SHCC_AC_OV_SHARED_BOUNDARIES")}</dt>
                <dd>
                  {placeNames(r.sharedBoundaries, 8, t) ||
                    (shared
                      ? n(shared, "SHCC_AC_OV_IN_COMMON")
                      : t("SHCC_AC_OV_NONE_IN_COMMON"))}
                </dd>
              </div>
              <div>
                <dt>{t("SHCC_AC_SUM_STAGE")}</dt>
                <dd>
                  {STAGE[o.status] ? t(STAGE[o.status]) : o.status || "—"}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </PopUp>
    );
  }

  // As in the prototype: DIGIT centres the alert's icon, heading and message (the ma-title and ma-lead spans give them
  // the prototype's size and colour), and the two buttons share the footer's width.
  const footer = [
    skip,
    <Button
      key="view"
      variation="primary"
      label={t("SHCC_AC_OV_VIEW_THEIRS")}
      onClick={() => setPane("view")}
    />,
  ];

  return (
    <PopUp
      type="alert"
      heading={heading}
      alertHeading={<span className="ma-title">{heading}</span>}
      alertMessage={<span className="ma-lead">{message}</span>}
      showAlertAsSvg
      iconFill="#B91900"
      style={POPUP_SIZE}
      equalWidthButtons
      onClose={onEdit}
      onOverlayClick={onEdit}
      footerChildren={footer}
    >
      {/* DIGIT's alert PopUp has no dialog role: the content carries it, named by the heading. */}
      <div
        className="ma ma-alert"
        role="alertdialog"
        aria-modal="true"
        aria-label={heading}
        aria-describedby="ac-ov-msg"
        ref={box}
        tabIndex={-1}
      >
        <p id="ac-ov-msg" className="ma-sr">
          {message}
        </p>
        {/* The cross closes the popup and goes back to edit the campaign. */}
        <div className="ma-x">
          <Button
            variation="link"
            size="medium"
            icon="Close"
            iconFill="#505A5F"
            label=""
            ariaLabel={t("SHCC_AC_OV_CLOSE")}
            title={t("SHCC_AC_OV_CLOSE")}
            onClick={onEdit}
          />
        </div>
        {results.length > 1 && (
          <div
            className="ma-pick"
            role="group"
            aria-label={t("SHCC_AC_OV_PICK")}
          >
            <Toggle
              name="ma-pick"
              options={results.map((x, k) => ({
                code: String(k),
                name: t("SHCC_AC_OV_PICK_ITEM", {
                  name:
                    typeOf(
                      x.match?.campaignTypes?.[x.otherCampaign?.id] ||
                        x.otherCampaign?.projectType,
                    )?.name ||
                    x.otherCampaign?.campaignName ||
                    t("SHCC_AC_OV_A_CAMPAIGN"),
                  org:
                    x.otherCampaign?.organisationName ||
                    t("SHCC_AC_OV_AN_ORGANISATION"),
                }),
              }))}
              optionsKey="name"
              selectedOption={String(at)}
              onSelect={(code) => {
                setAt(Number(code));
                setPane("compare");
              }}
            />
          </div>
        )}
        {shared > 0 && (
          <p className="ma-bar">
            {t("SHCC_AC_OV_MATCH", { score: r.matchScore ?? 0 })}
          </p>
        )}
        <table className="ma-cmp">
          <caption className="ma-sr">
            {t("SHCC_AC_OV_COMPARED", { name: theirName, org: theirOrg })}
          </caption>
          <thead>
            <tr>
              <th scope="col">{t("SHCC_AC_OV_DETAIL")}</th>
              <th scope="col">{t("SHCC_AC_OV_YOURS")}</th>
              <th scope="col">{t("SHCC_AC_OV_THEIRS")}</th>
              <th scope="col">{t("SHCC_AC_OV_RESULT")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className={`ma-r-${row.res}`}>
                <th scope="row">{t(row.label)}</th>
                <td>{row.mine}</td>
                <td>{row.theirs}</td>
                <td>{result(row)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {todo.length > 0 && (
          <div className="ma-todo">
            <AlertCard
              label={t("SHCC_AC_OV_TODO")}
              additionalElements={[
                <ul key="todo">
                  {todo.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>,
              ]}
            />
          </div>
        )}
        {findDates && <FreeDates find={findDates} onDates={onDates} />}
      </div>
    </PopUp>
  );
};

export default OverlapPopup;
