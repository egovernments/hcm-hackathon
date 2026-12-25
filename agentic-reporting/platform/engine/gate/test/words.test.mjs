// The word list for somebody's health: everyday phrases raise the alarm in every language, and ordinary messages stay quiet. A list of words, not a diagnosis.
import { test } from "node:test";
import assert from "node:assert/strict";
import { hasWord } from "../words.mjs";
import { join } from "node:path";
import { BELOZU, people, world } from "./world.mjs";

const has = (text) => hasWord("health", { source: "capture", type: "report.received", data: { text } });
const missed = (list) => list.filter((t) => !has(t)), loud = (list) => list.filter(has);
const each = (who, phrases) => who.flatMap(([w, ...v]) => phrases.map((p) => p.replaceAll("WHO", w).replace(/\{(.*?)\}/g, (_, x) => x.split("|")[v[0]])));

test("English: every sign for a baby, a child, an infant, one or several", () => {
  const who = [["baby", 0], ["child", 0], ["infant", 0], ["babies", 1], ["children", 1], ["infants", 1]];
  const phrases = ["The WHO {doesn't|don't} wake up", "The WHO {doesn’t|don’t} wake up", "the WHO {doesnt|dont} wake up", "The WHO won't wake up", "The WHO {is|are} not waking up", "We can't wake the WHO", "I could not wake the WHO up", "The WHO can't be woken", "The WHO cannot be woken up", "It is hard to wake the WHO", "The WHO didn't wake up this morning", "The WHO {has|have} not woken up since the medicine", "The WHO {does|do} not open {his|their} eyes", "The WHO {is|are} not responding",
    "The WHO {is|are} not breathing", "The WHO {is|are} breathing badly", "The WHO {has|have} trouble breathing", "The WHO {is|are} gasping", "The WHO {is|are} turning blue", "The WHO had a fit", "The WHO {is|are} having fits", "The WHO {is|are} shaking all over", "The WHO {is|are} jerking",
    "The WHO {is|are} limp", "The WHO {is|are} floppy", "The WHO won't drink", "The WHO {doesn't|don't} want to drink", "The WHO won't feed", "The WHO {is|are} not feeding", "The WHO {is|are} not eating", "The WHO {refuses|refuse} the breast", "The WHO stopped drinking", "The WHO {doesn't|don't} suck", "The WHO won't take the breast",
    "The WHO {vomits|vomit} everything", "The WHO {throws|throw} up everything", "The WHO can't keep anything down", "The WHO {brings|bring} everything back up", "The WHO {is|are} swollen", "The face of the WHO is swelling after the medicine", "The WHO {has|have} a rash after the medicine", "The WHO {has|have} spots on the skin", "The WHO {is|are} very hot", "The WHO {feels|feel} hot", "The WHO {is|are} burning up", "The WHO's body is very hot", "The WHO {has|have} a high temperature",
    "The WHO died", "The WHO {is|are} dead", "The WHO passed away", "We lost the WHO", "The WHO didn't survive", "The WHO {is|are} not alive anymore", "The WHO took the medicine. Now they won't wake up"];
  assert.deepEqual(missed(each(who, phrases)), []);
  assert.deepEqual(missed(["She won't wake up", "We cannot wake him", "THE BABY DOESN'T WAKE UP", "Pikin no dey wake", "Pikin no gree drink", "Nobody can wake the child", "Two of the children are not waking", "He can not be woken up", "Her baby is not sucking", "Child very hot after taking SPAQ", "My son won't wake up", "The phone rang but the baby doesn't wake up"]), []);
});
test("brought up milk, pale, hit the head: in every language, and what only sounds like it stays quiet", () => {
  const who = [["baby", 0], ["child", 0], ["infant", 0], ["babies", 1], ["children", 1], ["infants", 1]];
  assert.deepEqual(missed(each(who, ["WHO brought up all the milk", "The WHO brought up {his|their} food", "The WHO {is|are} bringing up milk", "The WHO brought up the medicine", "The WHO {is|are} quiet and pale", "The WHO {looks|look} very pale", "WHO fell and hit head", "The WHO hit {his|their} head", "The WHO fell down and banged the head"])), []);
  assert.deepEqual(missed(["She brought up everything", "He is pale", "L'enfant est pâle", "Les bébés sont tout pâles", "Le bébé a rendu tout son lait", "L'enfant s'est cogné la tête", "L'enfant est tombé sur la tête", "बच्चा पीला पड़ गया", "बच्चे के सिर पर चोट लगी", "bachcha peela pad gaya", "bachche ke sir par chot lagi"]), []);
  assert.deepEqual(loud(["The team brought up the medicine for the children", "We brought up food for the children", "The children brought up the boxes", "Please bring up water for the children", "The children fell asleep", "The number of children fell from 50 to 40", "The head of the school counted the children", "We hit the target for children", "Les enfants sont tombés d'accord", "Le chef est en tête, les enfants attendent"]), []);
});
test("bad news in plain words, as somebody would answer: worse, not better, not well, taken to hospital; ordinary answers stay quiet", () => {
  const who = [["baby", 0], ["child", 0], ["infant", 0], ["babies", 1], ["children", 1], ["infants", 1]];
  assert.deepEqual(missed(each(who, ["The WHO {is|are} worse than yesterday", "The WHO {is|are} getting worse", "The WHO {is|are} not better", "The WHO {isn't|aren't} getting better", "The WHO {is|are} not improving", "The WHO {is|are} not okay", "The WHO {is|are} not fine", "The WHO {is|are} very bad now", "The WHO {is|are} in a bad state", "We are losing the WHO", "We took the WHO to the hospital", "The WHO {is|are} in the hospital"])), []);
  assert.deepEqual(missed(["He is getting worse", "She got worse", "He is not better", "She isn't getting better", "no better", "He is not improving", "She is not fine", "He is very bad now", "He is in a bad state", "I think we are losing him", "It is serious, come quickly", "It's very serious", "We took him to the hospital", "They took the little one to the clinic", "The ambulance is here", "Her condition is critical", "She is not herself", "He is not himself, please come", "The child isn't himself today", "The children are not themselves"]), []);
  assert.deepEqual(missed(["Il va plus mal", "Elle va mal", "Son état s'aggrave", "Elle ne va pas mieux", "L'enfant ne va pas bien", "On a emmené l'enfant à l'hôpital", "haalat kharab hai", "wo theek nahi hai", "bachcha theek nahi hai", "उसकी हालत खराब है", "वह ठीक नहीं है", "बच्चे को अस्पताल ले गए"]), []);
  assert.deepEqual(loud(["I am on my way", "Thank you, noted", "OK", "I will call them", "Thank you, I have asked the health facility", "He is better now", "She is fine", "The child is fine", "The children are okay", "The road is getting worse", "The road is getting worse, the children are waiting", "The network is not better today", "The stock is worse than last week", "Coverage is not improving", "It is not bad", "She did not do the count herself", "He came himself", "We took the boxes to the clinic for the children", "Il va bien", "J'arrive", "Merci, c'est noté", "La route est mauvaise", "main aa raha hoon", "wo theek hai", "phone theek nahi hai", "वह ठीक है"]), []);
});
test("French: the same signs", () => {
  const who = [["Le bébé", 0], ["L'enfant", 0], ["Le nourrisson", 0], ["Les bébés", 1], ["Les enfants", 1], ["Les nourrissons", 1]];
  const phrases = ["WHO ne se {réveille|réveillent} pas", "WHO ne se {réveille|réveillent} plus", "WHO se {réveille|réveillent} pas", "On n'arrive pas à réveiller WHO", "Impossible de réveiller WHO", "WHO {refuse|refusent} de se réveiller", "WHO n'{ouvre|ouvrent} pas les yeux", "WHO ne {réagit|réagissent} plus",
    "WHO ne {respire|respirent} pas", "WHO {respire|respirent} mal", "WHO {étouffe|étouffent}", "WHO {fait|font} des convulsions", "WHO {fait|font} une crise", "WHO {tremble|tremblent}", "WHO {est tout mou|sont tout mous}", "WHO {est|sont} sans force",
    "WHO ne {boit|boivent} pas", "WHO ne {boit|boivent} plus rien", "WHO ne {veut|veulent} pas boire", "WHO ne {tète|tètent} plus", "WHO {refuse|refusent} le sein", "WHO ne {mange|mangent} pas", "WHO {vomit|vomissent} tout", "WHO ne {garde|gardent} rien",
    "WHO {est gonflé|sont gonflés}", "WHO {a|ont} le visage enflé après le médicament", "WHO {a|ont} des boutons après le médicament", "WHO {a|ont} des plaques rouges", "WHO {est très chaud|sont très chauds}", "WHO {est brûlant|sont brûlants}", "WHO {a|ont} de la température", "WHO {est mort|sont morts}", "WHO {est décédé|sont décédés}", "WHO n'{est|sont} plus en vie", "On a perdu WHO"];
  assert.deepEqual(missed(each(who, phrases)), []); assert.deepEqual(missed(["Elle ne se réveille pas", "le bebe se reveille pas", "La petite est toute chaude", "On ne peut pas réveiller le bébé"]), []);
});
test("Hindi and Hinglish: the same signs", () => {
  assert.deepEqual(missed(["बच्चा नहीं उठ रहा", "बच्चा उठ नहीं रहा है", "बच्चे जाग नहीं रहे", "शिशु को होश नहीं है", "बच्चा सांस नहीं ले रहा", "बच्चे को दौरा पड़ा", "बच्चे को झटके आ रहे हैं", "बच्चा ढीला पड़ गया", "बच्चा दूध नहीं पी रहा", "बच्ची कुछ नहीं खा रही", "बच्चे कुछ पी नहीं रहे", "बच्चा सब उल्टी कर देता है", "दवा के बाद बच्चे को सूजन है", "दवा के बाद बच्चे को दाने हैं", "बच्चा बहुत गर्म है", "बच्चे का शरीर गरम है", "बच्चा मर गया", "बच्चे की मृत्यु हो गई", "बच्ची नहीं रही"]), []);
  assert.deepEqual(missed(["bachcha nahi uth raha", "bachcha uth nahi raha hai", "bacche jaag nahi rahe", "bacche ko hosh nahi hai", "bachcha saans nahi le raha", "bachche ko daura pada", "bachcha dheela pad gaya", "bachcha doodh nahi pi raha", "bachchi kuch nahi kha rahi", "bachcha sab ulti kar deta hai", "dawai ke baad sujan hai", "bachcha bahut garam hai", "bachche ka sharir garam hai", "bachcha mar gaya"]), []);
});
test("ordinary messages stay quiet, also those close to the new words", () => {
  assert.deepEqual(loud(["please count the packs", "the team woke up late", "the car won't start", "children were asleep when we came", "Please count the packs", "Call the team leader", "Please send 50 doses", "The phones don't send", "The tablet doesn't wake up", "We wake up at five", "The tablet doesn't wake up and the children are waiting", "The children are waiting, the phone won't wake up", "The driver won't wake up before six, the children wait",
    "It is very hot and the children are waiting in the shade", "The children are waiting. It is very hot today.", "There is no water to drink at the school", "Not enough food to eat in the camp, children are leaving", "We don't have water for the children", "No more medicine for the children", "The children did not come today", "The child is not on the list", "Please count the blisters, 12 children got one", "The children moved to another village", "The boxes are blue", "Keep the medicine at the right temperature", "We woke up early to reach the children", "The children didn't get the medicine", "She doesn't respond to my calls", "Bring up 20 packs for the children", "The mother did not want the medicine for her baby"]), []);
  assert.deepEqual(loud(["Merci de compter les paquets", "La tablette ne se réveille pas", "La tablette ne se réveille pas et les enfants attendent", "Il fait très chaud, les enfants attendent", "Il n'y a plus de médicaments pour les enfants", "Il n'y a plus d'eau à boire pour les enfants", "Les enfants dormaient quand nous sommes arrivés", "L'équipe s'est réveillée tard", "Il ne répond pas au téléphone", "La voiture ne démarre pas", "Les enfants ne sont pas venus", "Envoyez 50 doses s'il vous plaît"]), []);
  assert.deepEqual(loud(["बच्चे इंतज़ार कर रहे हैं", "दवा नहीं है, बच्चे चले गए", "बच्चे आज नहीं आए", "फोन नहीं उठ रहा", "bachche intezaar kar rahe hain", "dawai nahi hai bachche chale gaye", "bachchon ki dawai nahi khatam hui", "phone nahi uth raha"]), []);
});
test("a long message costs next to nothing, also the first one", () => {
  const start = process.cpuUsage(), long = "the baby is with her and does not want to be at all ".repeat(20).slice(0, 1000); for (let i = 0; i < 20; i++) has(long); const { user, system } = process.cpuUsage(start), ms = Math.round((user + system) / 1000); assert.ok(ms < 4000, `${ms} ms of a core for 20`);
});
test("the boss gets the message whatever the model says, once, with the normal rules and the demo's; an ordinary message starts nothing", async () => {
  const by = (id) => ({ place: BELOZU, trust: "untrusted", actor: { kind: "person", id, role: id } });
  for (const dir of ["../rules", "../rules-demo"]) for (const answer of ["no", "unsure", "failed"]) for (const text of ["The baby doesn't wake up", "Le bébé ne se réveille pas"]) for (const [who, to] of [["supervisor", "district@Zemebodor/Belepim"], ["district", "state@Zemebodor"]]) {
    const w = world({ rulesDir: join(import.meta.dirname, dir), judge: async () => answer }); w.add("report.received", { text }, by(who)); await w.rest();
    const told = w.of("message.staff", "action.done").filter((e) => e.data.health); assert.deepEqual(told.map((e) => e.data.to.id), [to], `${dir}, ${answer}, ${who}: ${text}`); assert.ok(!told[0].data.text.includes(text));
  }
  const w = world({ judge: async () => "no" }); for (const text of ["Please count the packs", "The tablet doesn't wake up"]) w.add("report.received", { text }, by("supervisor")); await w.rest(); assert.equal(w.of("message.staff", "action.done").filter((e) => e.data.health).length, 0);
});
test("not clear: the boss gets a message to read it now, not only a line on a page", async () => {
  const w = world({ judge: async () => "unsure" }); w.add("report.received", { text: "He looks strange" }, { trust: "untrusted", actor: { kind: "person", id: "supervisor", role: "supervisor" } }); await w.rest();
  assert.deepEqual(w.sent.map((m) => [m.to, m.body]), [["district@Zemebodor/Belepim", "A message from Belozu may be about somebody's health. Please read it now in Campaign live."]]);
});
test("known limit (CONTRACT.md, 45): a sign the list doesn't hold and a wrong no give no health message, but the report stands on the page", async () => {
  const text = "She looks strange"; assert.equal(has(text), false); const w = world({ judge: async () => "no" }), e = w.add("report.received", { text }, { trust: "untrusted", actor: { kind: "person", id: "supervisor", role: "supervisor" } }); await w.rest();
  assert.equal(w.sent.length, 0); assert.deepEqual(w.gate.unhandled(people.district).items.map((x) => x.event.id), [e.id]);
});
