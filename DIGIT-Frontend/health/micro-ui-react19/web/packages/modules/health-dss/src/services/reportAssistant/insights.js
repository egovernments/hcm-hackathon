/** The insight cards of the report service: which area to look at and which cards are worth showing. */
import { RA } from "../../configs/reportAssistant/keys";
import { labelOf } from "./reportSpec";

/** The deepest area that everything sits under, such as the only state of a country; none when the top level already has several. */
export const focusArea = async (client, criteria) => {
  let focus;
  // Hierarchies are a handful of levels deep; the limit guards against a loop in the data.
  for (let depth = 0; depth < 8; depth += 1) {
    const { boundaries } = await client.boundaries({ ...criteria, ...(focus && { parentCode: focus.code }) });
    if (boundaries.length !== 1) break;
    [focus] = boundaries;
  }
  return focus;
};

/** A forecast that only repeats today's coverage tells nobody anything. */
export const worthShowing = ({ rule, values = {} }) => rule !== "FORECAST_TO_TARGET" || Math.abs(values.forecastPct - values.coveragePct) >= 1;

export const fill = (text, values) => text.replace(/\{(\w+)\}/g, (whole, name) => values[name] ?? whole);

/** What others ask for, worded in the screen's language; a report the screen has no name for is left out. */
export const usageLines = (usage = [], names, t) =>
  usage
    .filter(({ rule, window, templateCode }) => RA[`USAGE_${rule}`] && RA[`USAGE_${window}`] && names[templateCode])
    .map(({ rule, templateCode, window, runs }) => ({
      key: `${rule}-${templateCode}`,
      templateCode,
      text: fill(t(RA[`USAGE_${rule}`]), { runs, report: names[templateCode], window: t(RA[`USAGE_${window}`]) }),
    }));

/**
 * A card's figure and sentence, worded here from its values so that they follow the screen's
 * language. A rule without wording of its own keeps the service's text.
 */
export const headline = ({ rule, values = {}, boundaryCode }, nameOf, t) => {
  const area = boundaryCode ? nameOf(boundaryCode) : "";
  if (rule === "BOUNDARIES_BEHIND_TARGET" && values.areaCount) {
    return {
      figure: `${values.behindCount}/${values.areaCount}`,
      caption: t(RA.INSIGHTS_CAPTION_BEHIND),
      share: (100 * values.behindCount) / values.areaCount,
      sentence: fill(t(RA.INSIGHTS_BEHIND), { ...values, area }),
    };
  }
  if (rule === "FORECAST_TO_TARGET" && values.forecastPct !== undefined) {
    return {
      figure: `${values.forecastPct}%`,
      caption: t(RA.INSIGHTS_CAPTION_FORECAST),
      share: values.forecastPct,
      sentence: fill(t(RA.INSIGHTS_FORECAST), { ...values, area }),
    };
  }
  if (rule === "STOCK_RISK" && values.balanceCount) {
    const atRisk = values.lowCount + values.negativeCount;
    return {
      figure: `${atRisk}/${values.balanceCount}`,
      caption: t(RA.INSIGHTS_CAPTION_STOCK),
      share: (100 * atRisk) / values.balanceCount,
      sentence: fill(t(RA.INSIGHTS_STOCK), { ...values, area }),
    };
  }
  return {};
};

/** The findings in one line: the first one, or that there is only news of what others use. */
export const summaryLine = ([card], nameOf, t) => (card ? headline(card, nameOf, t).sentence || labelOf(t, card.titleCode) : t(RA.USAGE_TITLE));
