// What the pages say about sending. Only what the engine itself says in /api/status `sending`: { simulated, nobody_real, channels: { email: "preview" | "test_inbox" | "real", … } }.
// While everything is simulated, or the engine says nothing about its channels, every sentence stays as it was: the top of the page already says it.
let known = null;
/** Calls are switched on: they ring on our own call page. Otherwise a call is only shown here, like an SMS. */
const rings = (s) => s?.nobody_real === true && s.channels?.call === "own_page";
export const setSending = (status) => { const s = status?.sending; known = s?.simulated === false && s.channels ? s.channels : null; };
const way = (connector) => known?.[connector] ?? null;

export const nobodyGets = (status) => {
  const s = status?.sending;
  if (rings(s) && (s.simulated === true || s.channels.email === "test_inbox")) return `${s.simulated === true ? "SMS, WhatsApp and emails" : "SMS and WhatsApp"} are only shown here. Phone calls ring on our own call page.${s.simulated === true ? "" : " Emails go to our test inbox."} No real person gets anything.`;
  if (s?.simulated === true) return "Messages are simulated. Nobody receives anything.";
  return s?.simulated === false && s.nobody_real === true && s.channels?.email === "test_inbox" ? "SMS, WhatsApp and phone calls are only shown here. Emails go to our test inbox. No real person gets anything." : "";
};
/** Who answers for the agents. If the engine doesn't say, neither does the page. A prepared answer that stands in for the model has a `why` in its story. */
export const whoAnswers = (status) => ({ prepared: "The agents' answers are prepared for this demo. No AI model reads the messages here.", model: "An AI model reads the messages here. It can be wrong. If a prepared answer stands in for it, the story says so." })[status?.answers] ?? "";
/** A message that is shown here only; nothing left the engine by this way. What goes to HCM is no message and keeps its own words. */
export const isPreview = (d) => d?.connector !== "hcm" && way(d?.connector) === "preview";

/** The same before it is sent, for a proposal by hand. The engine names the kind; one this page doesn't know is not explained. */
export const nextStep = (kind) => ({ test_inbox: "The email goes to our test inbox.", own_page: "The call rings on our own call page.", preview: "The message is only shown here. Nothing goes out by SMS, WhatsApp or phone.", simulated: "Sending is simulated. Nobody receives anything." })[kind] ?? null;

const ALSO = {
  done: (a) => ({ text: way(a.connector) === "test_inbox" ? "Also sent by email, to our test inbox." : "Also sent by email." }),
  failed: (a) => ({ text: `The email wasn't sent: ${a.reason || "The reason isn't known."}`, bad: true }),
  unsure: () => ({ text: "The email may or may not have been sent.", bad: true }),
};
/** The lines under a message: how it went out, and what became of the email beside it. [{ text, bad }]. The event's own type speaks only about the first way. */
export function ways(e) {
  if (!/^action\.(done|failed|unsure)$/.test(e?.type ?? "")) return [];
  const d = e.data ?? {}, own = isPreview(d) ? { text: "Preview only: it is shown here and wasn't sent this way." } : e.type === "action.done" && way(d.connector) === "test_inbox" ? { text: "It went to our test inbox." } : null;
  return [own, ...(Array.isArray(d.also) ? d.also : []).filter((a) => a?.connector === "email").map((a) => (ALSO[a.result] ?? ALSO.unsure)(a))].filter(Boolean);
}
