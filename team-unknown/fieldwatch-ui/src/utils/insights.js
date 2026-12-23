// Labels for GET /api/insights. As everywhere: "worth checking", never an accusation.

export const INSIGHT_TYPES = {
  FREQUENT: { label: "Keeps coming up", icon: "↻" },
  COMPLEX_CASE: { label: "Flags that belong together", icon: "◈" },
  SIMILAR_OR_DUPLICATE: { label: "Probably the same event", icon: "≈" },
  WEAK_CLOSURE: { label: "Closed, but check again", icon: "✓" },
  SUPPORT_NEEDED: { label: "A supervisor may need help", icon: "♡" },
  EARLY_WARNING: { label: "May spread", icon: "↗" },
  FALSE_ALARM_PATTERN: { label: "Often a false alarm", icon: "○" },
};

export const CONFIDENCE = { LOW: "Not sure yet", MEDIUM: "Fairly sure", HIGH: "Quite sure" };

/** The engine's RejectReason codes. */
export const REJECT_REASONS = {
  NOT_USEFUL: "Not useful to me",
  WRONG_CAUSE: "The cause is wrong",
  ALREADY_KNOWN: "Already known",
  NOT_A_PROBLEM: "Not a problem here",
  OTHER: "Other",
};

export const INSIGHT_TABS = { OPEN: "To decide", ACCEPTED: "Accepted", REJECTED: "Rejected" };
