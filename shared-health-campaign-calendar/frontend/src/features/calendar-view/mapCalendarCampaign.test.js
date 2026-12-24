import { areasOf, mapCalendarCampaign, mapCalendarCampaigns } from "./mapCalendarCampaign";
import { diseaseForType } from "./model";

// Shaped like the sandbox's answers from POST /v1/campaign/_search.
const fromService = (over = {}) => ({
  id: "a1",
  sourceSystem: "HCM",
  campaignNumber: "CMP-1",
  campaignName: "SMC Round 1 - Nampula",
  campaignType: "SMC",
  projectType: "SMC",
  organisationName: "Ministry of Health",
  stage: "PLANNED",
  status: "PLANNED",
  country: null,
  startDate: new Date(2027, 1, 1).getTime(),
  endDate: new Date(2027, 2, 6).getTime(),
  ...over,
});

describe("mapCalendarCampaign with the sandbox's data", () => {
  it("uses the service's type code before any word in the names", () => {
    // MR-DN is an alias of SMC; read as words, "MR" looks like measles-rubella.
    const c = mapCalendarCampaign(fromService({ campaignName: "MR-DN_december_2026_calender", projectType: "MR-DN" }));
    expect(c.disease).toBe("malaria");
  });

  it("falls back to the words when the type code is missing or unknown", () => {
    expect(mapCalendarCampaign(fromService({ campaignType: null, projectType: "measles-rubella" })).disease).toBe("measles");
    expect(mapCalendarCampaign(fromService({ campaignType: "NEW_TYPE", campaignName: "Polio mop-up" })).disease).toBe("polio");
  });

  it.each(["CANCELLED", "DRAFT", "draft"])("leaves %s campaigns off the public calendar", (status) => {
    expect(mapCalendarCampaign(fromService({ status }))).toBeNull();
  });

  it("carries the organisation's logo only from the service's own path", () => {
    const logoOf = (organisationLogoUrl) => mapCalendarCampaign(fromService({ organisationLogoUrl })).organisationLogo;
    expect(logoOf("/v1/partners/p1/logo?v=2")).toMatch(/\/v1\/partners\/p1\/logo\?v=2$/);
    expect(logoOf("https://elsewhere.example/logo.png")).toBe("");
    expect(logoOf(undefined)).toBe("");
  });

  it("keeps a campaign without a country, with an empty country key", () => {
    const c = mapCalendarCampaign(fromService());
    expect(c.countryKey).toBe("");
    expect(c.organisation).toBe("Ministry of Health");
  });

  it("maps a whole answer, dropping drafts and cancelled campaigns", () => {
    const list = mapCalendarCampaigns([fromService(), fromService({ id: "a2", status: "DRAFT" }), fromService({ id: "a3", status: "CANCELLED" })]);
    expect(list.map((c) => c.id)).toEqual(["a1"]);
  });

  it("reads area codes from the details when area names are missing", () => {
    expect(areasOf({ areas: [], Boundaries: [{ code: "MZ" }, { code: "MZ_NAMPULA" }, {}] })).toEqual(["MZ", "MZ_NAMPULA"]);
    expect(areasOf({ areas: ["Nampula"], Boundaries: [{ code: "MZ" }] })).toEqual(["Nampula"]);
    expect(areasOf(undefined)).toEqual([]);
  });
});

describe("diseaseForType", () => {
  it.each([
    ["SMC", "malaria"],
    ["BEDNET", "malaria"],
    ["irs", "malaria"],
    ["POLIO", "polio"],
    ["MEASLES_RUBELLA", "measles"],
    ["VITAMIN_A", "vita"],
    ["DEWORMING", "ntd"],
    ["NTD_SCHISTO", "ntd"],
    ["YELLOW_FEVER", "other"],
    [" CHOLERA ", "other"],
  ])("maps %s to %s", (code, disease) => {
    expect(diseaseForType(code)).toBe(disease);
  });

  it("knows nothing about other codes", () => {
    expect(diseaseForType("SOMETHING_ELSE")).toBeNull();
    expect(diseaseForType(undefined)).toBeNull();
  });
});

describe("what happens during a campaign", () => {
  it("keeps the activities the team reported, earliest first, as whole days", () => {
    const c = mapCalendarCampaign(
      fromService({
        activities: [
          { startDate: "2027-02-10", endDate: "2027-02-12", what: "  House-to-house visits " },
          { startDate: "2027-02-01", endDate: "2027-02-03", what: "Training" },
        ],
      })
    );
    expect(c.reported.map((a) => a.what)).toEqual(["Training", "House-to-house visits"]);
    expect(c.reported[0].e - c.reported[0].s).toBe(2);
  });

  it("drops activities without a name or valid dates, and has none when the service sends none", () => {
    const c = mapCalendarCampaign(
      fromService({
        activities: [
          { startDate: "2027-02-10", endDate: "2027-02-09", what: "Backwards" },
          { startDate: "2027-02-10", endDate: "2027-02-11", what: " " },
          { startDate: null, endDate: "2027-02-11", what: "No start" },
          null,
        ],
      })
    );
    expect(c.reported).toEqual([]);
    expect(mapCalendarCampaign(fromService()).reported).toEqual([]);
  });

  it("gives the address of the partner's logo, when they set one", () => {
    const c = { id: "c1", status: "PLANNED", startDate: Date.UTC(2027, 1, 3, 12), endDate: Date.UTC(2027, 1, 6, 12) };
    expect(mapCalendarCampaign({ ...c, organisationLogoUrl: "/v1/partners/u1/logo?v=1" }).organisationLogo).toBe("/campaign-calendar/v1/partners/u1/logo?v=1");
    expect(mapCalendarCampaign(c).organisationLogo).toBe("");
  });
});
