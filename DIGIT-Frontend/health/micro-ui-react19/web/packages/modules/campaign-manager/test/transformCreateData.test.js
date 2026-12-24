import { transformCreateData } from "../src/utils/transformCreateData";

// The wizard builds additionalDetails afresh on every save, and project-factory stores what it is
// given, so the owner's answer to the calendar popup has to be carried over or an edit erases it.
describe("transformCreateData and the calendar share answer", () => {
  beforeEach(() => {
    global.Digit = {
      ULBService: { getCurrentTenantId: () => "mz" },
      Utils: { date: { convertDateToEpoch: () => 200 } },
    };
  });

  afterEach(() => {
    delete global.Digit;
  });

  const build = (additionalDetails) =>
    transformCreateData({
      totalFormData: {},
      hierarchyType: "MICROPLAN",
      params: { CampaignName: "Bednet round 1", additionalDetails },
      formData: {},
      id: "c1",
    }).CampaignDetails.additionalDetails;

  it("keeps a yes", () => {
    expect(build({ shareToCalendar: true }).shareToCalendar).toBe(true);
  });

  it("keeps a no", () => {
    expect(build({ shareToCalendar: false }).shareToCalendar).toBe(false);
  });

  it("adds nothing when the owner was never asked", () => {
    expect(build({})).not.toHaveProperty("shareToCalendar");
    expect(build(undefined)).not.toHaveProperty("shareToCalendar");
  });
});
