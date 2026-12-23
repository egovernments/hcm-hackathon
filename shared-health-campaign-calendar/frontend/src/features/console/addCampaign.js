/**
 * Rules of the "add by hand" form, apart from the screens: the empty draft, each step's checks, and the
 * CampaignDetails the calendar service takes (POST /v1/campaign/addToCalendar, POST /v1/clash/_check).
 */

export const STEPS = ["details", "dates", "where", "stage", "review"];

/** Where a campaign added by hand comes from: its sourceSystem. HCM is never sent by a partner. */
export const PLATFORMS = Object.freeze([
  { key: "MANUAL", name: "SHCC_CS_PLATFORM_MANUAL", idLabel: null },
  { key: "DHIS2", name: "SHCC_CS_PLATFORM_DHIS2", idLabel: "SHCC_CS_ID_DHIS2", idHint: "SHCC_CS_ID_DHIS2_HINT" },
  { key: "COMMCARE", name: "SHCC_CS_PLATFORM_COMMCARE", idLabel: "SHCC_CS_ID_COMMCARE", idHint: "SHCC_CS_ID_COMMCARE_HINT" },
  { key: "REVEAL", name: "SHCC_CS_PLATFORM_REVEAL", idLabel: "SHCC_CS_ID_REVEAL", idHint: "SHCC_CS_ID_REVEAL_HINT" },
]);
export const platformOf = (key) => PLATFORMS.find((p) => p.key === key) || PLATFORMS[0];

export const emptyDraft = (organisation = "") => ({
  name: "",
  type: "",
  organisation,
  planUrl: "",
  externalId: "",
  start: "",
  end: "",
  activities: [],
  country: "",
  areas: [],
  stage: "",
});

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const URL_RE = /^https?:\/\/\S+$/i;

/** Midday UTC of a calendar date: the same calendar day in any time zone the service may use. */
export const dayMs = (iso) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)), 12);

/** "Nigeria / Plateau / Jos North" to ["Nigeria", "Plateau", "Jos North"]. */
export const toPath = (text) =>
  String(text)
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);

/** The checks of one step: { field: messageKey }. Empty when the step is fine. */
export const checkStep = (step, d) => {
  const e = {};
  if (step === "details") {
    if (!d.name.trim()) e.name = "SHCC_CS_ERR_NAME";
    if (!d.type) e.type = "SHCC_CS_ERR_TYPE";
    if (d.planUrl.trim() && !URL_RE.test(d.planUrl.trim())) e.planUrl = "SHCC_CS_ERR_PLAN_URL";
  }
  if (step === "dates") {
    if (!ISO.test(d.start)) e.start = "SHCC_CS_ERR_START";
    if (!ISO.test(d.end)) e.end = "SHCC_CS_ERR_END";
    else if (ISO.test(d.start) && d.end < d.start) e.end = "SHCC_CS_ERR_END_BEFORE";
    d.activities.forEach((a, i) => {
      if (!a.what.trim()) e[`what-${i}`] = "SHCC_CS_ERR_STEP_WHAT";
      if (!ISO.test(a.start) || !ISO.test(a.end) || a.end < a.start) e[`when-${i}`] = "SHCC_CS_ERR_STEP_DATES";
      else if (ISO.test(d.start) && ISO.test(d.end) && (a.start < d.start || a.end > d.end)) e[`when-${i}`] = "SHCC_CS_ERR_STEP_OUTSIDE";
    });
  }
  if (step === "where" && !d.country.trim()) e.country = "SHCC_CS_ERR_COUNTRY";
  if (step === "stage" && !d.stage) e.stage = "SHCC_CS_ERR_STAGE";
  return e;
};

/** The first step with a problem, or null when the whole draft is fine. */
export const firstProblem = (d) => STEPS.find((s) => Object.keys(checkStep(s, d)).length) || null;

/** The draft as the service's CampaignDetails. No areas picked: the whole country. */
export const toDetails = (d, sourceSystem) => {
  const out = {
    campaignName: d.name.trim(),
    projectType: d.type,
    startDate: dayMs(d.start),
    endDate: dayMs(d.end),
    areas: d.areas.length ? d.areas.map((a) => ({ path: toPath(a) })) : [{ path: [d.country.trim()] }],
    sourceSystem,
    stage: d.stage,
  };
  if (d.externalId.trim()) out.id = d.externalId.trim();
  if (d.organisation.trim()) out.organisationName = d.organisation.trim();
  if (d.planUrl.trim()) out.planUrl = d.planUrl.trim();
  const steps = d.activities.filter((a) => a.what.trim());
  if (steps.length) out.activities = steps.map((a) => ({ what: a.what.trim(), startDate: dayMs(a.start), endDate: dayMs(a.end) }));
  return out;
};
