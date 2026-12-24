import React, { useCallback, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { withNames } from "../../../services/reportAssistant/areas";
import { focusArea, summaryLine, usageLines, worthShowing } from "../../../services/reportAssistant/insights";
import ErrorNote from "./ErrorNote";
import InsightRow from "./InsightRow";

const SHOWN = "HCM_RA_INSIGHTS_SHOWN";

/**
 * What the service noticed in the campaign without being asked, a few findings at a time. A finding about
 * areas behind leads into the worst of them. What others ask for
 * comes below. It is one line until the user opens it, which the browser remembers. Nothing is shown when there is nothing to tell.
 */
const InsightsPanel = ({ client, context, locale, names, onReport, onOpen, onDismissed }) => {
  const { t } = useTranslation();
  const { tenantId, contextId } = context;
  const [inside, setInside] = useState(null);
  const [failure, setFailure] = useState(null);
  const [shown, setShown] = useState(() => window.localStorage.getItem(SHOWN) === "true");

  const start = useLoad(
    useCallback(async () => ({ focus: await focusArea(client, { tenantId, contextId, locale }) }), [client, tenantId, contextId, locale])
  );
  const focus = start.data?.focus;
  const boundaryCode = inside?.code || focus?.code;
  // The cards of one area, with the names of the areas right under it, which the cards speak of.
  const load = useCallback(async () => {
    const [{ insights, usage }, { boundaries }] = await Promise.all([
      client.insights({ tenantId, contextId, ...(boundaryCode && { boundaryCode }), includeStale: true }),
      client.boundaries({ tenantId, contextId, locale, ...(boundaryCode && { parentCode: boundaryCode }) }),
    ]);
    return { insights, usage, boundaries };
  }, [client, tenantId, contextId, locale, boundaryCode]);
  const loaded = useLoad(start.data ? load : null);
  const cards = (loaded.data?.insights || []).filter(worthShowing).slice(0, 3);
  const areas = withNames([...(loaded.data?.boundaries || []), ...[focus, inside].filter(Boolean)], t);
  const nameOf = (code) => areas.find((area) => area.code === code)?.label || code;

  const asked = usageLines(loaded.data?.usage, names, t);

  if (!inside && !cards.length && !asked.length) return null;

  const toggle = () => {
    window.localStorage.setItem(SHOWN, String(!shown));
    setShown(!shown);
  };

  const gotIt = async (id) => {
    try {
      await client.acknowledgeInsights(tenantId, [id]);
      onDismissed(id);
      loaded.reload();
    } catch (error) {
      setFailure(error);
    }
  };

  return (
    <section className="ra-insights" aria-label={t(RA.INSIGHTS)}>
      <header>
        <h2>{t(RA.INSIGHTS)}</h2>
        {!shown && <p>{cards.length || asked.length ? summaryLine(cards, nameOf, t) : t(RA.INSIGHTS_NONE)}</p>}
        {shown && inside && (
          <nav>
            <button type="button" className="ra-insight-back" onClick={() => setInside(null)}>
              ← {focus ? nameOf(focus.code) : t(RA.INSIGHTS_BACK)}
            </button>
            <span aria-current="page">{inside.label}</span>
          </nav>
        )}
        <button type="button" className="ra-insight-toggle" aria-expanded={shown} onClick={toggle}>
          {shown ? t(RA.INSIGHTS_HIDE) : `${t(RA.INSIGHTS_SHOW)} (${cards.length + asked.length})`}
        </button>
      </header>
      {shown && (
        <>
          <ErrorNote error={failure} />
          {inside && !loaded.loading && !cards.length && <p className="ra-note">{t(RA.INSIGHTS_NONE)}</p>}
          <ul>
            {cards.map((card) => {
              const worst = card.values?.worstBoundaryCode;
              return (
                <InsightRow
                  key={card.id}
                  card={card}
                  nameOf={nameOf}
                  locale={locale}
                  onLook={worst && worst !== boundaryCode ? () => setInside({ code: worst, label: nameOf(worst) }) : undefined}
                  // The report window offers the areas of the top level only, so a deeper finding opens its ancestor there.
                  onReport={card.rule === "STOCK_RISK" ? undefined : () => onReport(inside ? inside.label : nameOf(worst || card.boundaryCode))}
                  onDismiss={() => gotIt(card.id)}
                />
              );
            })}
          </ul>
          {asked.length > 0 && (
            <>
              <h3 className="ra-usage-title">{t(RA.USAGE_TITLE)}</h3>
              <ul>
                {asked.map((line) => (
                  <li key={line.key} className="ra-insight">
                    <p className="ra-insight-text">{line.text}</p>
                    <Button variation="secondary" size="medium" label={t(RA.USAGE_OPEN)} onClick={() => onOpen(line.templateCode)} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
};

InsightsPanel.propTypes = {
  client: PropTypes.object.isRequired,
  context: PropTypes.object.isRequired,
  locale: PropTypes.string.isRequired,
  /** Report names by code, as the page shows them. */
  names: PropTypes.objectOf(PropTypes.string).isRequired,
  onReport: PropTypes.func.isRequired,
  onOpen: PropTypes.func.isRequired,
  onDismissed: PropTypes.func.isRequired,
};

export default InsightsPanel;
