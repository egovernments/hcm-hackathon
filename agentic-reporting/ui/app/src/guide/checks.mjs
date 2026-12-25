// A finding of the problem log as a sentence people would say, in English and French: "In Yarori, 32% of households were never visited (240 of 758)."
// The figures are only moved, never worked out again: they are read from the words of src/read/facts.mjs. Words this file doesn't know stay as they are, after the place's name.
const num = (x) => x.replace(/,/g, "\u202f"), dec = (x) => x.replace(".", ","), MONTH = { Jan: "janvier", Feb: "février", Mar: "mars", Apr: "avril", May: "mai", Jun: "juin", Jul: "juillet", Aug: "août", Sep: "septembre", Oct: "octobre", Nov: "novembre", Dec: "décembre" };
const jour = (d) => d.replace(/([A-Z][a-z]{2})[a-z]*/, (_x, m) => MONTH[m] ?? m), cyc = (c) => c ? ` au cycle ${c}` : "";
const UNIT = { nets: ["moustiquaires", "comptées"], treatments: ["traitements", "comptés"] };
const ODD = { "too fast": "trop rapides", "outside working hours": "hors des heures de travail", "entered in a batch": "saisis en une fois", "same place": "même lieu", "no location": "sans position", "possible shared handover point": "point de remise peut-être commun" };
const share = (en, fr) => [(m) => ["IN", `, ${m[1]}% ${en} (${m[2]} of ${m[3]})${m[4] ? `, against ${m[4]}% in the whole campaign` : ""}.`], (m) => ["À ", `, ${m[1]}\u00a0% ${fr} (${num(m[2])} sur ${num(m[3])})${m[4] ? `, contre ${m[4]}\u00a0% pour toute la campagne` : ""}.`]];
const BASE = "(\\d+)% \\(([\\d,]+) of ([\\d,]+)\\)(?:, against (\\d+)% in the whole campaign)?\\.$", re = (s) => new RegExp(s);
/** What the log says, then what stands before and after the place's name: English, French. */
const RULES = [
  [re("^Households never visited: " + BASE), ...share("of households were never visited", "des ménages n’ont jamais été visités")],
  [re("^Visits refused: " + BASE), ...share("of visits were refused", "des visites ont été refusées")],
  [re("^Visits that ended without treatment: " + BASE), ...share("of visits ended without treatment", "des visites se sont terminées sans traitement")],
  [/^Medicine for ages (\d+) to (\d+) months ran out: none left at the end of (\d+) days(?: in cycle (\d+))?\.$/, (m) => ["", ` ran out of medicine for ages ${m[1]} to ${m[2]} months. None was left at the end of ${m[3]} ${m[3] === "1" ? "day" : "days"}${m[4] ? ` in cycle ${m[4]}` : ""}.`], (m) => ["À ", `, le médicament pour les ${m[1]} à ${m[2]} mois a manqué. Il n’en restait plus à la fin de ${m[3]} ${m[3] === "1" ? "journée" : "journées"}${cyc(m[4])}.`]],
  [/^Reached (\d+(?:\.\d+)?)% of its target(?: in cycle (\d+))?\.$/, (m) => ["", ` reached ${m[1]}% of its target${m[2] ? ` in cycle ${m[2]}` : ""}.`], (m) => ["", ` a atteint ${dec(m[1])}\u00a0% de son objectif${cyc(m[2])}.`]],
  [/^Fell from (\d+(?:\.\d+)?)% of its target in cycle (\d+) to (\d+(?:\.\d+)?)% in cycle (\d+)\.$/, (m) => ["", ` fell from ${m[1]}% of its target in cycle ${m[2]} to ${m[3]}% in cycle ${m[4]}.`], (m) => ["", ` est passé de ${dec(m[1])}\u00a0% de son objectif au cycle ${m[2]} à ${dec(m[3])}\u00a0% au cycle ${m[4]}.`]],
  [/^(\d+) distributor(?:'s phone|s' phones) never synced, or stopped,(?: in cycle (\d+))?\. Their visits are missing here\.$/, (m) => ["IN", `, ${m[1] === "1" ? "1 distributor's phone" : `${m[1]} distributors' phones`} never synced, or stopped${m[2] ? ` in cycle ${m[2]}` : ""}. Their visits are missing.`], (m) => ["À ", m[1] === "1" ? `, le téléphone d’un distributeur n’a jamais synchronisé, ou plus du tout${cyc(m[2])}. Ses visites manquent.` : `, les téléphones de ${m[1]} distributeurs n’ont jamais synchronisé, ou plus du tout${cyc(m[2])}. Leurs visites manquent.`]],
  [/^Some records(?: in cycle (\d+))? look unusual \(([^)]*)\), from (\d+) distributors?\. A reason to ask, not proof of a mistake\.$/, (m) => ["IN", `, some records${m[1] ? ` in cycle ${m[1]}` : ""} look unusual (${m[2]}), from ${m[3]} ${m[3] === "1" ? "distributor" : "distributors"}. A reason to ask, not proof of a mistake.`], (m) => ["À ", `, des enregistrements de ${m[3]} ${m[3] === "1" ? "distributeur" : "distributeurs"} semblent inhabituels${cyc(m[1])} (${m[2].split(", ").map((x) => ODD[x] ?? x).join(", ")}). C’est une raison de demander, pas la preuve d’une erreur.`]],
  [/^(Treated children|Gave out nets), but no target was set\.$/, (m) => ["", ` ${m[1].toLowerCase()}, but no target was set.`], (m) => ["", ` a ${/nets/.test(m[1]) ? "remis des moustiquaires" : "traité des enfants"}, mais aucun objectif n’était fixé.`]],
  [/^([\d,]+) duplicate records on (one day|\d+ \w+)(?: in cycle (\d+))?\.$/, (m) => ["IN", `, there were ${m[1]} duplicate records on ${m[2]}${m[3] ? ` in cycle ${m[3]}` : ""}.`], (m) => ["À ", `, il y avait ${num(m[1])} enregistrements en double ${m[2] === "one day" ? "en un jour" : `le ${jour(m[2])}`}${cyc(m[3])}.`]],
  [/^([\d,]+) (\w+) should be left in the store, but ([\d,]+) were counted\.$/, (m) => ["", ` should have ${m[1]} ${m[2]} left in the store, but ${m[3]} were counted.`], (m) => ["", ` devrait avoir encore ${num(m[1])} ${(UNIT[m[2]] ?? [m[2]])[0]} en stock, mais ${num(m[3])} ont été ${(UNIT[m[2]] ?? [0, "comptés"])[1]}.`]],
  [/^([\d,]+) of ([\d,]+) nets had their code typed by hand, or no code\.$/, (m) => ["IN", `, ${m[1]} of ${m[2]} nets had their code typed by hand, or no code.`], (m) => ["À ", `, ${num(m[1])} moustiquaires sur ${num(m[2])} avaient un code saisi à la main, ou aucun code.`]],
  [/^Low activity: only (\d+) records? in the cycle\.$/, (m) => ["", ` sent only ${m[1]} ${m[1] === "1" ? "record" : "records"} in the cycle.`], (m) => ["", ` n’a envoyé que ${m[1]} ${m[1] === "1" ? "enregistrement" : "enregistrements"} pendant le cycle.`]],
  [/^Nothing arrived(?: in cycle (\d+))?\.(.*)$/, (m) => ["Nothing arrived from ", `${m[1] ? ` in cycle ${m[1]}` : ""}.${m[2]}`], (m) => ["Rien n’est arrivé de ", `${cyc(m[1])}.${m[2].replace("This does not mean zero.", "Cela ne veut pas dire zéro.").replace(/(\d+) (community|communities)(?=:)/g, (_x, k) => `${k} ${k === "1" ? "communauté" : "communautés"} `).replace(/(\d+) (community|communities) postponed(?=:)/g, (_x, k) => `${k} ${k === "1" ? "communauté reportée" : "communautés reportées"} `).replace(/nobody here has signed in yet, as far as we can tell\./g, "personne ne s’y est encore connecté, à notre connaissance.").replace(/the start was moved to (\d+ \w+)( \d{4})?\./g, (_x, d, y) => `le début a été repoussé au ${jour(d)}${y ?? ""}.`)}`]],
];
const FACILITY = /\b(clinic|centre|center|post|hospital|dispensary)\b/i;
/** [before, place, after]: the caller may make the place a link. */
export function sentence(text, place, lang = "en") {
  for (const [r, en, fr] of RULES) { const m = r.exec(text); if (m) { const [a, z] = (lang === "fr" ? fr : en)(m); return [a === "IN" ? (FACILITY.test(place) ? "At " : "In ") : a, place, z]; } }
  return ["", place, (lang === "fr" ? "\u00a0: " : ": ") + text];
}
const STEPS = {
  "Was too little planned, or did it arrive late? Compare the plan with the stock card.": "A-t-on prévu trop peu, ou est-ce arrivé en retard ? Comparez le plan avec la fiche de stock.",
  "Find the phones and sync them. This may be missing data, not missing work.": "Trouvez les téléphones et synchronisez-les. Il manque peut-être des données, pas du travail.",
  "Sync the silent phones first. The real figure may be higher.": "Synchronisez d’abord les téléphones muets. Le vrai chiffre est peut-être plus élevé.",
  "What changed after cycle 1: teams, stock, or willingness?": "Qu’est-ce qui a changé après le cycle 1 : les équipes, le stock ou l’accord des familles ?",
  "What stopped the teams? Ask them before planning more days.": "Qu’est-ce qui a arrêté les équipes ? Demandez-leur avant de prévoir d’autres jours.",
  "Were these homes on the route plan? Check it against the household list.": "Ces ménages étaient-ils sur le plan de route ? Comparez-le avec la liste des ménages.",
  "Was the community told before the visit? Speak to local leaders first.": "La communauté était-elle prévenue avant la visite ? Parlez d’abord aux responsables locaux.",
  "See which reason leads, then fix that one.": "Voyez quelle raison est la plus fréquente, puis réglez celle-là.",
  "Set a target, or this place cannot be judged.": "Fixez un objectif, sinon ce lieu ne peut pas être évalué.",
  "Check the target: it may be too low, or people were counted twice.": "Vérifiez l’objectif : il est peut-être trop bas, ou des personnes ont été comptées deux fois.",
  "Check who entered the same children twice.": "Voyez qui a saisi deux fois les mêmes enfants.",
  "Count again and compare with the delivery notes.": "Recomptez et comparez avec les bons de livraison.",
  "Check the scanner, and show the team how to scan.": "Vérifiez le lecteur de codes et montrez à l’équipe comment scanner.",
  "Ask how the records were made: at each home, or from paper later?": "Demandez comment les données ont été saisies : dans chaque ménage, ou plus tard à partir du papier ?",
  "Too few records to judge. Did work happen?": "Trop peu de données pour juger. Le travail a-t-il eu lieu ?",
  "Ask if the work has started here. If it has, sync the phones: one that never synced looks the same.": "Demandez si le travail a commencé ici. Si oui, synchronisez les téléphones : un téléphone jamais synchronisé donne la même image.",
};
/** What to do next, in the reader's language. A step this file doesn't know stays in English. */
export const stepIn = (step, lang = "en") => lang === "fr" ? (STEPS[step] ?? step).replace(/ (?=[?!:;])/g, "\u00a0") : step;
