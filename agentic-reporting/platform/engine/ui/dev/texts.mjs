// Two long messages and a list of scenes for the mock.
export const LONG = "Since this morning we have nothing left for the older children and I have been trying to reach the store since yesterday. ".repeat(6) + "Pleasesendsomething".repeat(9) + " <b>Thank you</b> <script>alert(1)</script>";
export const TEXT = "Belozu has 12 doses left for ages 12 to 59 months. The last delivery came on 9 July. Please prepare a delivery.";
/** Scenes with emails to the test inbox; "model" is the same with the real model reading. */
export const MAIL = new Set(["mail", "model", "calls"]);
/** What the status says about sending in a scene. */
export const sending = (scene) => MAIL.has(scene)
  ? { simulated: false, nobody_real: true, channels: { whatsapp: "preview", sms: "preview", call: scene === "calls" ? "own_page" : "preview", email: "test_inbox", hcm: "preview" } }
  : { simulated: true };
