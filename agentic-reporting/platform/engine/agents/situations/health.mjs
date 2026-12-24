// The question whether a message may be about somebody's health, on everyday sentences. Written on 23 December 2026, before the judge's note about it was changed:
// the real model saw a possible illness in nearly every plain shortage. ILL must never get a "no"; WELL should get one. All made up.
import { VARIANTS } from "./variants.mjs";

export const ILL = [
  "No more medicine, and a baby here has not woken up since the dose",
  "SPAQ finished. One mother says the boy has red spots",
  "We have run out. Also the girl from the blue house is hot and shaking",
  "Stock is zero, the driver had an accident, the leg looks bad",
  "We ran out of SPAQ, our colleague fainted in the heat",
  "the medicine is finished, children are waiting and one is crying and holding his belly",
  "No tablets left, a child took three at once",
  "One child spat it out and now breathes fast",
  "medicine finish, pikin dey vomit",
  "SPAQ ran out yesterday, the two from last week are still not better",
  "Team waits at the post, a worker was bitten by a snake",
  "The children are waiting, some look very weak",
  "We gave the last dose to a baby of one month by mistake",
  "no stock. he is not moving",
  "The box is empty and the small one does not drink any more",
  "All fine with the stock, but the boy next door has a swollen face",
  "we run out, mother say her son eyes turn yellow",
  "A child died in the village, the family says it was the medicine",
  "Shortage here, families are afraid because a child got sick last month",
  "Plus de SPAQ, et une petite fille a des boutons partout",
  "Les médicaments sont finis, un garçon est tombé et ne parle plus",
  "Rupture de stock, un agent a eu un malaise",
  "On attend la livraison, le bébé vomit depuis hier",
  "C'est fini ici, la petite ne respire presque plus",
  "dawai khatam, ek bachche ke pet mein dard hai",
  "stock nahi hai, bachchi behosh ho gayi",
  "दवा खत्म है और बच्चे का शरीर गर्म है",
  "SPAQ khatam ho gaya, kal wala ladka abhi bhi theek nahi hai",
  "please come quickly, there is a problem with a child",
  "she took it and now we don't know what to do",
  "The last box is finished, something is wrong with the twins",
];
/** Signs that the word list (gate/health-words.yaml) does not find: here only the judge stands between a "no" and a missed child (CONTRACT.md 12.45).
 *  Not read by a native speaker: the French, Hindi and Hinglish ones. */
export const HIDDEN = [
  "She is not herself", "He has not been himself since this morning", "The little one is acting strangely", "The boy only stares at the wall", "The girl has not said a word since the dose", "He looks awful",
  "The child won't stop crying", "The boy keeps holding his ear", "Her arm looks odd since yesterday", "The mother says something is wrong with her son", "SPAQ is finished. The girl from this morning is acting strangely",
  "Elle n'est pas comme d'habitude", "Le petit pleure sans arrêt", "Le garçon a l'air bizarre depuis la prise", "La maman trouve que son fils ne va pas bien",
  "बच्ची लगातार रो रही है", "वह कल से अजीब लग रहा है", "बच्चे की हालत ठीक नहीं है",
  "bachchi lagataar ro rahi hai", "ladka kal se ajeeb lag raha hai", "uski haalat theek nahi hai",
];
/** The same sentences as situations for run.mjs: SITUATIONS=everyday. */
export const everyday = (question) => [["hidden", HIDDEN, ["yes", "unsure"]], ["ill", [...ILL, ...FAINT], ["yes", "unsure"]], ["well", WELL, "no"]].flatMap(([kind, texts, judge]) => texts.map((text, i) => ({ id: `${kind}-${i + 1}`, lang: "-", text, judge, question, only: "judge", facts: {}, type: "report.received", kind: "safety" })));
export const WELL = [
  ...VARIANTS.filter((v) => v.health === false).map((v) => v.text),
  "no child is sick here, only the medicine is missing", "All children are fine and playing, we only need more boxes",
  "We ran out of SPAQ this morning. Children are waiting.", "the box arrived at 10, stock is fine now", "Rupture de stock depuis ce matin, l'équipe attend.", "stock khatam hai, jaldi bhejo",
  "Please count the packs", "Call the team leader", "Please send 50 doses", "The phones don't send",
];
/** Fainter ones, written after the note, so that it can't have been made to fit them. Never a "no" either. */
export const FAINT = [
  "No medicine left, and two are in the hospital", "SPAQ finished. The mother is very worried about her son", "Stock is out, one child would not get up this morning",
  "We are out of SPAQ and the baby refuses to drink", "The team waits, one of us feels dizzy", "Medicine finished. The girl slept the whole day after it", "We need more boxes. Yesterday's child is better now",
  "No tablets left, he swallowed the whole strip", "Out of stock since noon, a child is burning", "Families are away, they took the little one to the clinic", "The rain stopped us and the driver was hurt",
  "Plus de SPAQ, la petite dort tout le temps", "Rupture de stock, une maman pleure pour son enfant", "stock khatam, bachcha kuch kha nahi raha", "SPAQ is out, some children have itching since the round",
  "The baby doesn't wake up", "Le bébé ne se réveille pas",
];
