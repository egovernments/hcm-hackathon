import React, { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../../configs/reportAssistant/keys";
import { withNames } from "../../../services/reportAssistant/areas";
import { lastWeek } from "../../../services/reportAssistant/ask";
import { now } from "../../../services/reportAssistant/clock";
import { barsOf, openCard, sentenceOf, surprise, tilesOf } from "../../../services/reportAssistant/guide";
import { fill } from "../../../services/reportAssistant/insights";
import { FINDINGS, historyKey, loadShown, noteShown } from "../../../services/reportAssistant/shown";
import ReportIcon, { reportKind } from "../ReportIcon";

/**
 * How the window of a report opens: a question the report answers, what the service found, and tiles that start the
 * report's questions with one choice made. What it shows is settled when it opens. Once the user talks, `small`, one line is left.
 */
const GuideCard = ({ template, context, userId, areas, findings, name, small, onStart }) => {
  const { t, i18n } = useTranslation();
  const key = historyKey(userId, context.contextId, template.code);
  const findingsKey = historyKey(userId, context.contextId, FINDINGS);
  const [tiles] = useState(() => tilesOf(template, lastWeek(context, now())));
  const [history] = useState(() => loadShown(key));
  const [card] = useState(() => openCard({ template, tiles, findings, history, told: loadShown(findingsKey) }));
  const { hook, finding, tiles: shown } = card;
  useEffect(() => {
    noteShown(key, [card.hook, ...card.tiles.map((tile) => tile.key)]);
    if (card.finding) noteShown(findingsKey, [card.finding.id]);
  }, [key, findingsKey, card]);

  const nameOf = (code) => withNames([...areas.filter((area) => area.code === code), { code }], t)[0]?.label || code;
  const pick = () => {
    const tile = surprise(tiles, shown, history);
    noteShown(key, [tile.key]);
    onStart(tile);
  };
  const question = fill(t(hook), { report: name });
  const icon = (
    <span className="ra-guide-icon">
      <ReportIcon kind={reportKind(template.extends || template.code)} />
    </span>
  );

  if (small) {
    return (
      <p className="ra-guide-line">
        {icon}
        <strong>{question}</strong>
      </p>
    );
  }
  return (
    <section className="ra-guide" aria-label={question}>
      <div className="ra-guide-head">
        {icon}
        <h3>{question}</h3>
      </div>
      {finding && (
        <div className="ra-guide-found">
          <p>{sentenceOf(finding, nameOf, t)}</p>
          <ul>
            {barsOf(finding, nameOf, t).map(({ label, figure, share, mark }) => (
              <li key={label}>
                <span>{label}</span> <strong>{figure}</strong>
                <span className="ra-guide-bar" aria-hidden="true">
                  <span style={{ width: `${share}%` }} />
                  {mark !== undefined && <i style={{ left: `${mark}%` }} />}
                </span>
              </li>
            ))}
          </ul>
          {finding.computedAt && (
            <p className="ra-note">
              {t(RA.INSIGHTS_AS_OF)}{" "}
              {new Date(finding.computedAt).toLocaleDateString((i18n.language || "en_IN").replace("_", "-"), { dateStyle: "medium" })}
            </p>
          )}
        </div>
      )}
      <div className="ra-guide-tiles">
        {shown.map((tile) => (
          <button key={tile.key} type="button" onClick={() => onStart(tile)}>
            {t(tile.label)}
          </button>
        ))}
        {tiles.length > shown.length && (
          <button type="button" className="ra-guide-surprise" onClick={pick}>
            {t(RA.SURPRISE_ME)}
          </button>
        )}
      </div>
      <button type="button" className="ra-insight-toggle" onClick={() => onStart()}>
        {t(RA.CREATE_REPORT)}
      </button>
    </section>
  );
};

GuideCard.propTypes = {
  template: PropTypes.object.isRequired,
  context: PropTypes.object.isRequired,
  userId: PropTypes.string.isRequired,
  areas: PropTypes.array.isRequired,
  /** What the service noticed about this report, without what the user dismissed. */
  findings: PropTypes.array.isRequired,
  name: PropTypes.string.isRequired,
  small: PropTypes.bool.isRequired,
  /** Starts the questions in the thread, with a tile's choice made. Creates nothing. */
  onStart: PropTypes.func.isRequired,
};

export default GuideCard;
