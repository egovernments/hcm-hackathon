import { plainMessage } from "./plainMessage";

describe("plainMessage", () => {
  it("leaves out the field's name and the call that lists the choices", () => {
    expect(plainMessage('CampaignDetails.areas[0]: "India / Goa" matches more than one area')).toBe('"India / Goa" matches more than one area');
    expect(plainMessage("CampaignDetails.projectType 'FLU' is not a campaign type. Pick one from GET /v1/campaign-types: POLIO, SMC")).toBe("'FLU' is not a campaign type. Pick one: POLIO, SMC");
  });

  it("keeps a message that needs the field to make sense, and any other", () => {
    expect(plainMessage("CampaignDetails.campaignName is required to save a campaign")).toBe("CampaignDetails.campaignName is required to save a campaign");
    expect(plainMessage("End date is before the start date")).toBe("End date is before the start date");
    expect(plainMessage(undefined)).toBe("");
  });
});
