// Plain words for the codes the engine sends. One place, so every screen says the same thing.
import type { Severity, Status } from "./api/types";

export type Tone = "grey" | "blue" | "green" | "amber" | "red" | "violet";

export const STATUS: Record<Status, { text: string; tone: Tone }> = {
  OPEN: { text: "Not started", tone: "amber" },
  IN_REVIEW: { text: "In review", tone: "blue" },
  VALIDATED: { text: "Confirmed", tone: "blue" },
  ACTION_TAKEN: { text: "Action recorded", tone: "blue" },
  CLOSED: { text: "Closed", tone: "green" },
  DISMISSED: { text: "Dismissed", tone: "grey" },
  SUPERSEDED: { text: "Superseded", tone: "grey" },
};
export const ACTIVE: Status[] = ["OPEN", "IN_REVIEW", "VALIDATED", "ACTION_TAKEN"];
export const FINISHED: Status[] = ["CLOSED", "DISMISSED"];

export const SEVERITY: Record<Severity, { text: string; tone: Tone; colour: string }> = {
  HIGH: { text: "High", tone: "red", colour: "#912018" },
  MEDIUM: { text: "Medium", tone: "amber", colour: "#c77700" },
  LOW: { text: "Low", tone: "blue", colour: "#5b7fa3" },
};

export const ACTION: Record<string, { text: string; tone: "primary" | "secondary" | "quiet" }> = {
  IN_REVIEW: { text: "Start review", tone: "primary" },
  VALIDATED: { text: "Confirm it is real", tone: "primary" },
  ACTION_TAKEN: { text: "Record the action taken", tone: "primary" },
  CLOSED: { text: "Close the flag", tone: "primary" },
  DISMISSED: { text: "Dismiss", tone: "secondary" },
};
/** A note of at least this many characters is needed for the move (the engine checks too). */
export const NOTE_MIN: Record<string, number> = { VALIDATED: 3, ACTION_TAKEN: 3, CLOSED: 3, DISMISSED: 0 };

export const CHANNEL: Record<string, string> = {
  in_app: "In the app",
  sms: "SMS",
  whatsapp: "WhatsApp",
  email: "E-mail",
};
export const DELIVERY: Record<string, { text: string; tone: Tone }> = {
  delivered: { text: "Delivered", tone: "green" },
  sent: { text: "Sent", tone: "green" },
  simulated: { text: "Simulated (no gateway)", tone: "grey" },
  pending: { text: "Waiting to send", tone: "amber" },
  failed: { text: "Failed, will retry", tone: "red" },
};

export const LIKELIHOOD = { HIGH: "High likelihood", MEDIUM: "Medium likelihood", LOW: "Low likelihood" } as const;
export const CATEGORY = {
  benign: { text: "Possible innocent explanation", tone: "green" },
  data_quality: { text: "Possible data issue", tone: "amber" },
  concerning: { text: "Needs verification", tone: "red" },
} as const;

export const FALLBACK_WHY: Record<string, string> = {
  invalid_pack: "the evidence could not be read",
  insufficient_evidence: "there was too little evidence to explain this flag",
  validation_failed: "the generated explanation did not pass the safety checks",
  post_validation_failed: "the generated explanation did not pass the safety checks",
  template_error: "an internal error occurred",
};

/** Why an AI explanation that was asked for is not shown. The rule-based one is shown instead. */
export const AI_WHY: Record<string, string> = {
  ai_off: "AI is switched off",
  ai_paused: "AI is paused after repeated problems",
  ai_budget: "today's AI limit is used up",
  ai_timeout: "the AI service took too long",
  ai_unreachable: "the AI service could not be reached",
  ai_busy: "the AI service is busy",
  ai_rejected: "the AI answer did not pass the safety checks",
  ai_declined: "the AI service declined to answer",
};

export const CHANNELS = ["in_app", "sms", "whatsapp", "email"] as const;
