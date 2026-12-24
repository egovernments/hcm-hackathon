/** What a new chat has to tell before the user asks: one thing at a time. */
import { RA } from "../../configs/reportAssistant/keys";
import { loadAreas, withNames } from "./areas";
import { fill, headline, usageLines, worthShowing } from "./insights";

const QUESTIONS = { BOUNDARIES_BEHIND_TARGET: RA.ASK_BEHIND, FORECAST_TO_TARGET: RA.ASK_FORECAST, STOCK_RISK: RA.ASK_STOCK };

/** The findings of a new chat, with what others ask for and the names of the areas; null when nothing was found. */
export const loadOpening = async (client, { locale, ...criteria }, insights = []) => {
  const cards = insights.filter(worthShowing);
  if (!cards.length) return null;
  const [usage, areas] = await Promise.all([
    client.insights(criteria).then(
      (answer) => answer.usage,
      () => []
    ),
    loadAreas(client, { ...criteria, locale }).catch(() => []),
  ]);
  return { cards, usage, areas };
};

/**
 * The findings, then what others ask for. `hidden` are the findings the user has dismissed or was already told.
 * Without a finding left there is nothing, so that the chat opens with its questions alone.
 */
export const openingLines = ({ cards, usage, areas }, names, hidden, t) => {
  // An area above or below the ones on offer has only HCM's own name for its code.
  const nameOf = (code) => withNames([...areas.filter((area) => area.code === code), { code }], t)[0]?.label || code;
  const found = cards
    .filter(({ id }) => !hidden.includes(id))
    .map((card) => ({
      key: card.id,
      text: headline(card, nameOf, t).sentence || card.text,
      question: QUESTIONS[card.rule] && fill(t(QUESTIONS[card.rule]), { area: nameOf(card.boundaryCode) }),
      report: card.actions?.find(({ action }) => action === "GENERATE_REPORT"),
    }));
  return found.length ? [...found, ...usageLines(usage, names, t)] : [];
};
