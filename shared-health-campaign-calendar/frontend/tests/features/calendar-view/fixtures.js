// Shared test data for the calendar view's modules.
import { mk } from "../../../src/features/calendar-view/dates";

/** "2027-02-01" → the view's day number. */
export const day = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return mk(y, m - 1, d);
};

/** A campaign as the view holds it (after mapCalendarCampaign), with any field overridden. */
export const campaign = (over = {}) => ({
  id: "c1",
  code: "CMP-1",
  name: "Polio NID",
  countryKey: "nigeria",
  disease: "polio",
  intervention: "nOPV2",
  organisation: "Org A",
  source: "hcm",
  sourceSystem: "HCM",
  stage: "confirmed",
  rounds: [{ s: day("2027-02-01"), e: day("2027-02-05") }],
  areas: [],
  areaCount: null,
  campaignNumber: "CMP-1",
  planUrl: null,
  ...over,
});

/** Country resolver like the page's: a known name for a key, "" for a campaign without a country. */
export const countryName = (key) => ({ nigeria: "Nigeria", chad: "Chad", "": "SHCC_COUNTRY_NOT_GIVEN" })[key] ?? key;
