import { checkStep, dayMs, emptyDraft, firstProblem, platformOf, toDetails, toPath } from "./addCampaign";

const full = (over = {}) => ({
  ...emptyDraft("Helping Hands"),
  name: "Polio round 2",
  type: "POLIO",
  start: "2027-03-01",
  end: "2027-03-05",
  country: "Nigeria",
  stage: "PLANNED",
  ...over,
});

describe("add by hand: rules", () => {
  it("starts empty, with the partner's organisation", () => {
    expect(emptyDraft("X")).toMatchObject({ name: "", organisation: "X", areas: [], activities: [] });
    expect(emptyDraft().organisation).toBe("");
  });

  it("knows each platform, and falls back to by hand", () => {
    expect(platformOf("DHIS2").idLabel).toBe("SHCC_CS_ID_DHIS2");
    expect(platformOf("NOPE").key).toBe("MANUAL");
  });

  it("reads a date as midday UTC, the same day in any time zone", () => {
    expect(new Date(dayMs("2027-03-01")).toISOString()).toBe("2027-03-01T12:00:00.000Z");
  });

  it("splits a name path", () => {
    expect(toPath(" Nigeria / Plateau /Jos North ")).toEqual(["Nigeria", "Plateau", "Jos North"]);
  });

  it("checks the details step", () => {
    expect(checkStep("details", emptyDraft())).toEqual({ name: "SHCC_CS_ERR_NAME", type: "SHCC_CS_ERR_TYPE" });
    expect(checkStep("details", full({ planUrl: "plan.doc" }))).toEqual({ planUrl: "SHCC_CS_ERR_PLAN_URL" });
    expect(checkStep("details", full({ planUrl: "https://plans.example.org/1" }))).toEqual({});
  });

  it("checks the dates step and each activity", () => {
    expect(checkStep("dates", full({ start: "", end: "" }))).toEqual({ start: "SHCC_CS_ERR_START", end: "SHCC_CS_ERR_END" });
    expect(checkStep("dates", full({ end: "2027-02-01" }))).toEqual({ end: "SHCC_CS_ERR_END_BEFORE" });
    const activities = [
      { what: "", start: "2027-03-01", end: "2027-03-02" },
      { what: "Door to door", start: "2027-03-04", end: "2027-03-02" },
      { what: "Late", start: "2027-03-04", end: "2027-03-09" },
      { what: "Fine", start: "2027-03-01", end: "2027-03-05" },
    ];
    expect(checkStep("dates", full({ activities }))).toEqual({
      "what-0": "SHCC_CS_ERR_STEP_WHAT",
      "when-1": "SHCC_CS_ERR_STEP_DATES",
      "when-2": "SHCC_CS_ERR_STEP_OUTSIDE",
    });
  });

  it("checks where and stage", () => {
    expect(checkStep("where", full({ country: " " }))).toEqual({ country: "SHCC_CS_ERR_COUNTRY" });
    expect(checkStep("stage", full({ stage: "" }))).toEqual({ stage: "SHCC_CS_ERR_STAGE" });
    expect(checkStep("review", full())).toEqual({});
  });

  it("finds the first step with a problem", () => {
    expect(firstProblem(full())).toBeNull();
    expect(firstProblem(full({ country: "" }))).toBe("where");
  });

  it("turns the draft into the service's CampaignDetails", () => {
    expect(toDetails(full(), "MANUAL")).toEqual({
      campaignName: "Polio round 2",
      projectType: "POLIO",
      startDate: Date.UTC(2027, 2, 1, 12),
      endDate: Date.UTC(2027, 2, 5, 12),
      areas: [{ path: ["Nigeria"] }],
      sourceSystem: "MANUAL",
      stage: "PLANNED",
      organisationName: "Helping Hands",
    });
  });

  it("sends places, the platform's id, the plan link and the activities", () => {
    const d = full({
      organisation: " ",
      externalId: " IpHINAT79UW ",
      planUrl: "https://plans.example.org/1",
      areas: ["Nigeria / Plateau / Jos North"],
      activities: [
        { what: " Health centres ", start: "2027-03-01", end: "2027-03-02" },
        { what: "  ", start: "2027-03-03", end: "2027-03-03" },
      ],
    });
    const out = toDetails(d, "DHIS2");
    expect(out).toMatchObject({
      id: "IpHINAT79UW",
      planUrl: "https://plans.example.org/1",
      areas: [{ path: ["Nigeria", "Plateau", "Jos North"] }],
      sourceSystem: "DHIS2",
      activities: [{ what: "Health centres", startDate: Date.UTC(2027, 2, 1, 12), endDate: Date.UTC(2027, 2, 2, 12) }],
    });
    expect(out.organisationName).toBeUndefined();
  });
});
