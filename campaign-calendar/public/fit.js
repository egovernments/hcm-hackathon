// Advice on whether two campaigns fit together. Fixed rules on what each type needs in the field, with results from
// published campaigns. It only advises: people decide. A health expert should confirm the medicine rules for real use.
import { typeOf } from "./parts.js";

/**
 * What each type needs. skill: "injection" needs a trained vaccinator, "spray" a trained operator, "volunteer" a short course.
 * where: how it usually reaches people. who: whom it is for. heavy: too much to carry from house to house.
 */
const NEEDS = {
  polio: { skill: "volunteer", where: "door", who: "young" }, measles: { skill: "injection", where: "post", who: "young" }, bednet: { skill: "volunteer", where: "post", who: "all", heavy: true },
  malaria: { skill: "volunteer", where: "door", who: "young", fixed: "Its rounds must be at least 28 days apart, so its dates cannot move freely." }, vitamin: { skill: "volunteer", where: "door", who: "young", light: true },
  deworming: { skill: "volunteer", where: "door", who: "young", light: true }, nutrition: { skill: "volunteer", where: "door", who: "young", light: true }, mda: { skill: "volunteer", where: "door", who: "all" },
  hpv: { skill: "injection", where: "school", who: "girls" }, cholera: { skill: "volunteer", where: "post", who: "all" },
};
const PLACE = { door: "goes from house to house", post: "works from fixed posts", school: "works in schools" };
const NIGER = ["Niger, 2005", "https://www.cdc.gov/MMWR/preview/mmwrhtml/mm5533a2.htm"], TOGO = ["Togo, 2004", "https://www.cdc.gov/mmwr/preview/mmwrhtml/mm5439a6.htm"], TANZANIA = ["Tanzania, 2014", "https://pmc.ncbi.nlm.nih.gov/articles/PMC5014249/"];
const AMP = ["Net campaign toolkit", "https://thecompassforsbc.org/wp-content/uploads/20.20LLIN20Tool20Kit20AMP.pdf"], GPEI = ["Polio programme guide, 2025", "https://polioeradication.org/wp-content/uploads/2025/06/GPEI-MultiAntigenGuide-20250610.pdf"];
/** Pairs with published results or guidance. level: good, parts (share only some things) or apart. */
const PAIRS = {
  "bednet+polio": { level: "parts", points: [["good", "Coverage", "Can stay high. Togo reached over 90% for both in one campaign."], ["warn", "Workload", "Heavy. The nets for 25 homes weigh about 29 to 60 kg, too much for polio teams to carry."], ["warn", "Timing", "Do not let polio wait for the nets, above all in an outbreak."]], tip: "Share the plan, training days and messages. Use a separate team or posts for the nets.", from: [TOGO, NIGER, AMP] },
  "polio+vitamin": { level: "good", points: [["good", "Coverage", "Vitamin A reached over 80% of children in five African countries when given with polio drops."], ["good", "Workload", "Small. Both are given by mouth to young children at home."]], tip: "In a polio outbreak, keep the polio date and fit vitamin A around it.", from: [["Five African countries, 2013-14", "https://pubmed.ncbi.nlm.nih.gov/27364094/"], GPEI] },
  "deworming+polio": { level: "good", points: [["good", "Workload", "Small. Both are given by mouth, and the tablets are light."], ["info", "Ages", "Deworming starts at 12 months. Polio drops also go to younger babies."]], tip: "Agree the order of giving and train for both together.", from: [GPEI] },
  "nutrition+polio": { level: "good", points: [["good", "Workload", "Small. Measuring a child's arm needs only a tape."], ["info", "Follow-up", "Agree where to send children who are malnourished."]], from: [GPEI] },
  "measles+polio": { level: "parts", points: [["info", "How it works", "Measles needs trained vaccinators at posts. Polio drops can go from house to house."], ["warn", "Timing", "Keep them apart if joining would delay an outbreak response."]], tip: "Share the plan, transport and messages. Give the drops before the injection.", from: [["Measles and polio guide, 2026", "https://polioeradication.org/wp-content/uploads/2026/03/Operational-best-practices-for-integrated-measles-polio-20260325.pdf"]] },
  "mda+polio": { level: "parts", points: [["good", "Coverage", "Madagascar reached 77% together and 73% apart for the medicine."], ["good", "Cost", "Lower, by sharing training, transport and supervision."], ["warn", "Safety", "Ask a health expert which medicines may be given on the same visit."]], tip: "Share training, transport and supervision.", from: [["Madagascar, 2023", "https://pmc.ncbi.nlm.nih.gov/articles/PMC11687289/"]] },
  "malaria+vitamin": { level: "good", points: [["good", "Coverage", "In Sokoto, Nigeria, vitamin A rose from 2% to 59% of children, and malaria medicine did not drop."], ["warn", "Workload", "Slower. The daily target was cut from 70 to 60 children, and many teams still worked longer."]], tip: "Add a day or more workers, and pay for the extra time.", from: [["Sokoto, Nigeria", "https://pmc.ncbi.nlm.nih.gov/articles/PMC9258179/"]] },
  "malaria+nutrition": { level: "good", points: [["good", "Coverage", "In Guinea, malaria medicine coverage did not drop when children were also measured."], ["info", "Workload", "There, supervisors did the measuring, not the teams giving medicine."]], tip: "Agree who measures, and where to send malnourished children.", from: [["Guinea", "https://pubmed.ncbi.nlm.nih.gov/37258746/"]] },
  "bednet+malaria": { level: "parts", points: [["info", "Results", "Countries have done both, but we found no study that measured it."], ["warn", "Workload", "Nets are heavy, and malaria teams go from house to house."], ["warn", "Timing", "Malaria medicine rounds must stay at least 28 days apart."]], tip: "Share the household list and messages. Use a separate team for the nets.", from: [AMP] },
  "bednet+measles": { level: "good", points: [["good", "Coverage", "In Madagascar, 71% were vaccinated where nets were given, and 59% where not."], ["warn", "Timing", "Have the nets there first. In Kenya, vaccination was postponed because nets came late."]], tip: "Hand over the nets at the vaccination post.", from: [["Madagascar", "https://pubmed.ncbi.nlm.nih.gov/22273490/"], TOGO, AMP] },
  "measles+vitamin": { level: "good", points: [["good", "Coverage", "Tanzania reached over 90% when it combined measles-rubella, vitamin A and other medicines."], ["info", "Workload", "Vitamin A can be given by volunteers at the same post."]], from: [TANZANIA] },
  "mda+measles": { level: "parts", points: [["good", "Coverage", "Tanzania reached over 90% when it combined them."], ["warn", "People", "Few of the workers who usually give the medicine took part, because vaccines need more training."]], tip: "Share posts, transport and messages. Keep trained vaccinators for the injections.", from: [TANZANIA] },
  "deworming+measles": { level: "good", points: [["good", "Coverage", "Togo reached over 90% for measles with deworming, polio and nets in one week."], ["info", "Workload", "Deworming tablets can be given by volunteers at the same post."]], from: [TOGO] },
  "deworming+vitamin": { level: "good", points: [["good", "Workload", "Small. Both are light and given by mouth to young children."], ["info", "Ages", "Vitamin A starts at 6 months, deworming at 12 months."]], tip: "Vitamin A needs at least one month after the last dose.", from: [] },
  "deworming+mda": { level: "apart", points: [["warn", "Safety", "Both may contain the same medicine, so people could get it twice."]], tip: "Ask a health expert first, and compare the medicines in both.", from: [] },
  "malaria+mda": { level: "apart", points: [["warn", "Safety", "Some of these medicines should not be given together without a health expert's approval."], ["warn", "Timing", "Malaria medicine rounds must stay at least 28 days apart."]], tip: "Ask a health expert first. You can still share planning and transport.", from: [] },
  "cholera+polio": { level: "apart", points: [["warn", "Safety", "Guidance differs on giving these two vaccines at the same time."]], tip: "Ask a health expert first. You can still share planning and transport.", from: [] },
  "deworming+hpv": { level: "parts", points: [["warn", "Coverage", "In Uganda, HPV reached 73% with child health days and 88% on its own in schools."], ["info", "Ages", "HPV is for girls of 9 to 14."]], tip: "Share the school visit, but keep separate lists.", from: [["Uganda", "https://pmc.ncbi.nlm.nih.gov/articles/PMC4370128/"]] },
};
export const LEVELS = { good: ["good", "Good match"], parts: ["info", "Share only some parts"], apart: ["warn", "Better kept apart"], check: ["warn", "Check first"], none: ["info", "No advice yet"] };

/** For a pair without published results: what follows from their needs. */
const byNeeds = (a, b, x, y) => {
  const points = [], say = (...p) => points.push(p), of = (test) => (test(x) ? a : b).category;
  if (x.heavy !== y.heavy && (x.heavy || y.heavy)) say("warn", "Workload", "Bednets are too heavy to carry on a visit from house to house.");
  if ((x.skill === "injection") !== (y.skill === "injection")) say("info", "People", `${of((n) => n.skill === "injection")} needs trained vaccinators. Volunteers can do the other.`);
  if (x.where !== y.where) say("info", "How it works", `${a.category} usually ${PLACE[x.where]}, and ${b.category} ${PLACE[y.where]}.`);
  if (x.who !== y.who) say("info", "Ages", "They are for different groups of people.");
  [x, y].forEach((n) => n.fixed && say("warn", "Timing", n.fixed));
  const level = points.length ? "parts" : "good";
  if (!points.length) say("good", "Workload", "Similar people, places and kind of worker.");
  return { level, points, tip: level === "parts" ? "Share planning, transport and messages." : null, from: [] };
};

const SKILL = { injection: "trained vaccinators", spray: "trained sprayers", volunteer: "volunteers with a short training" }, WHO = { young: "young children", all: "everyone or every household", girls: "girls of 9 to 14" };
/** How a type usually reaches people, in one sentence, or null for a type we do not know. */
export const needsOf = (category) => { const n = NEEDS[typeOf(category)]; return n ? `${category} is for ${WHO[n.who]}, usually ${PLACE[n.where]}, and needs ${SKILL[n.skill]}.${n.heavy ? " The supplies are heavy." : ""}${n.fixed ? ` ${n.fixed}` : ""}` : null; };

/** Advice for two campaigns: {level, label, tone, points: [[tone, topic, text]], tip, from: [[name, link]]}. `known` tells whether results or guidance were published. */
export const fitOf = (a, b) => {
  const [p, q] = [typeOf(a.category), typeOf(b.category)], pair = PAIRS[[p, q].sort().join("+")];
  const found = a.category.toLowerCase() === b.category.toLowerCase() || (p === q && p !== "other") ? { level: "check", points: [["warn", "People", "Both deliver the same thing, so people could be reached twice."]], tip: "Merge if this is one campaign entered twice, or if you split the villages between you.", from: [] }
    : pair || (NEEDS[p] && NEEDS[q] ? byNeeds(a, b, NEEDS[p], NEEDS[q]) : { level: "none", points: [["info", "Results", `We have no field facts about ${NEEDS[p] ? b.category : a.category} yet.`]], tip: null, from: [] });
  const [tone, label] = LEVELS[found.level];
  return { ...found, tone, label, known: Boolean(pair && pair.from.length) };
};
