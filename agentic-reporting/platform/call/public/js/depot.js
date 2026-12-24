// "Contact the warehouse": the button before a call with what became of earlier requests, and the card during one. Who sees it, and every sentence about it, comes from the engine.
import { alertBox, h, icon, set } from "/engine-ui/js/dom.js";
import { get } from "/engine-ui/js/api.js";
const SIMULATED = "In this demo the message to the warehouse is simulated: nobody gets it.", OPEN = ["waiting", "approved", "done", "rejected", "expired", "failed", "unsure"];

/** Before the call. begin(typing): starts a call that opens with this. Stays empty for everybody who may not do it. */
export function depotBox({ placeName, begin }) {
  const box = h("section", { class: "depot", hidden: true, "aria-label": "Warehouse" });
  void get("/api/warehouse").then(({ warehouse: w }) => {
    if (!w?.places.length) return; const told = w.places.filter((p) => OPEN.includes(p.state) && p.say).slice(0, 3);
    set(box, h("button", { class: "dg-btn wide", type: "button", onclick: () => begin() }, icon("info"), "Contact the warehouse"),
      told.length > 0 && h("ul", null, told.map((p) => h("li", null, h("strong", null, `${placeName(p.place)}: `), p.say))), w.simulated && h("p", { class: "small" }, SIMULATED)); box.hidden = false;
  }).catch(() => { /* the engine can't be asked now: no button that couldn't work */ });
  return box;
}
/** During the call: the key and the card. act(what, words) as in main.js. */
export function depotCard({ act, placeName, trouble }) {
  const card = h("section", { class: "confirm", hidden: true, "aria-label": "Contact the warehouse" }); let was = "";
  const press = (what, words) => async () => { for (const b of card.querySelectorAll("button")) b.disabled = true; try { await act(what, words); } catch (e) { for (const b of card.querySelectorAll("button")) b.disabled = false; set(trouble, alertBox("error", "That didn't get through", h("p", null, `${e.message} Please press again.`))); } };
  const answer = (label, sign, what, words) => h("button", { class: "dg-btn answer", type: "button", onclick: press(what, words) }, sign && icon(sign), label);
  return { card, draw(w) {
    const now = JSON.stringify(w ?? null); if (now === was) return; was = now; card.hidden = !w || !["place", "yes", "sending"].includes(w.step); if (card.hidden) return set(card);
    set(card, h("p", { class: "ask" }, w.step === "place" ? "Which place needs medicine?" : w.question), w.step === "sending" ? h("p", { class: "small", role: "status" }, "Asking the warehouse…")
      : w.step === "place" ? h("div", { class: "answers depot-places" }, w.places.slice(0, 12).map((p) => answer(placeName(p).split(",")[0], null, "warehouse", p)), answer("Don't ask", "close", "no"))
        : h("div", { class: "answers" }, answer("Yes, ask", "check", "yes", w.ref), answer("No", "close", "no")), h("p", { class: "small" }, SIMULATED));
  } };
}
/** After the call. */
export const depotEnd = (w) => (w?.step !== "over" ? null : w.result ? alertBox("success", w.state === "waiting" ? "The request is waiting" : "The warehouse is being asked", h("p", null, w.result), !/simulated/.test(w.result) && h("p", null, SIMULATED)) : alertBox("info", "The warehouse wasn't asked in this call"));
