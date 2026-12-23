import {
  checkDraft,
  deepestAreas,
  draftOf,
  MAX_REASON,
  placesText,
  reasonText,
  REASONS,
  sameDraft,
  titleCase,
  toEditDetails,
} from "./campaignEdit";

const t = (key, values) => (values ? `${key} ${JSON.stringify(values)}` : key);

const detail = (over = {}, areas = ["nigeria", "nigeria/kano", "nigeria/kano/dala", "nigeria/kaduna"]) => ({
  Campaign: {
    id: "c1",
    externalId: "ext-1",
    sourceSystem: "MANUAL",
    campaignName: "Polio round 1",
    projectType: "Polio",
    campaignType: "POLIO",
    country: "nigeria",
    status: "PLANNED",
    stage: "PLANNED",
    startDate: Date.UTC(2027, 0, 10, 12),
    endDate: Date.UTC(2027, 0, 14, 12),
    ...over,
  },
  areas,
});

describe("reasonText", () => {
  it("keeps the chosen reason in the partner's words", () => {
    expect(reasonText("", "", t)).toBe("");
    expect(reasonText("SHCC_MY_REASON_NONE", "", t)).toBe("");
    expect(reasonText("SHCC_MY_REASON_CHANGED", "", t)).toBe("SHCC_MY_REASON_CHANGED");
    expect(reasonText(REASONS[0], "yes", t)).toBe('SHCC_MY_REASON_FOUND {"reason":"SHCC_MY_REASON_TOGETHER","answer":"SHCC_MY_YES"}');
    expect(reasonText(REASONS[0], "no", t)).toContain("SHCC_MY_NO");
  });

  it("is cut to what the service keeps", () => {
    expect(reasonText("SHCC_MY_REASON_CHANGED", "", () => "x".repeat(300))).toHaveLength(MAX_REASON);
  });
});

describe("area helpers", () => {
  it("title-cases place keys", () => {
    expect(titleCase("jos north")).toBe("Jos North");
    expect(titleCase("guinea-bissau")).toBe("Guinea-Bissau");
    expect(titleCase(undefined)).toBe("");
  });

  it("finds the deepest keys and the first-level places", () => {
    const keys = detail().areas;
    expect(deepestAreas(keys)).toEqual(["nigeria/kano/dala", "nigeria/kaduna"]);
    expect(deepestAreas()).toEqual([]);
    expect(placesText(keys)).toBe("Kano, Kaduna");
    expect(placesText()).toBe("");
  });
});

describe("the edit form's draft", () => {
  const start = draftOf(detail());

  it("starts from the stored campaign", () => {
    expect(start).toEqual({ name: "Polio round 1", country: "nigeria", type: "POLIO", start: "2027-01-10", end: "2027-01-14", places: "Kano, Kaduna" });
    expect(draftOf(undefined)).toEqual({ name: "", country: "", type: "", start: "", end: "", places: "" });
  });

  it("checks the fields", () => {
    expect(checkDraft(start)).toBe("");
    expect(checkDraft({ ...start, name: "  " })).toBe("SHCC_MY_ERR_FIELDS");
    expect(checkDraft({ ...start, type: "" })).toBe("SHCC_MY_ERR_FIELDS");
    expect(checkDraft({ ...start, end: "2027-01-09" })).toBe("SHCC_MY_ERR_END");
  });

  it("knows when nothing changed", () => {
    expect(sameDraft(start, { ...start, name: "Polio round 1 " })).toBe(true);
    expect(sameDraft(start, { ...start, end: "2027-01-15" })).toBe(false);
  });
});

describe("toEditDetails", () => {
  it("sends the stored campaign back with the new name and dates, keeping its areas and details", () => {
    const d = detail({
      organisationName: "Helping Hands",
      planUrl: "https://example.org/plan",
      tags: ["north"],
      seriesId: "s1",
      tenantId: "pg",
      activities: [{ what: "Training", startDate: Date.UTC(2027, 0, 10, 12), endDate: Date.UTC(2027, 0, 11, 12), extra: true }],
    });
    const start = draftOf(d);
    const out = toEditDetails(d, start, { ...start, name: " New name ", end: "2027-01-20" });
    expect(out).toEqual({
      id: "ext-1",
      sourceSystem: "MANUAL",
      campaignName: "New name",
      projectType: "Polio",
      startDate: Date.UTC(2027, 0, 10, 12),
      endDate: Date.UTC(2027, 0, 20, 12),
      status: "PLANNED",
      stage: "PLANNED",
      areas: [{ path: ["Nigeria", "Kano", "Dala"] }, { path: ["Nigeria", "Kaduna"] }],
      organisationName: "Helping Hands",
      planUrl: "https://example.org/plan",
      tags: ["north"],
      seriesId: "s1",
      tenantId: "pg",
      activities: [{ what: "Training", startDate: Date.UTC(2027, 0, 10, 12), endDate: Date.UTC(2027, 0, 11, 12) }],
    });
  });

  it("rebuilds the areas when the country or places change, and sends a new type as its code", () => {
    const d = detail({ stage: "ONGOING" });
    const start = draftOf(d);
    const named = toEditDetails(d, start, { ...start, places: "Kano, , Plateau", type: "SMC" }, () => "Nigeria");
    // Kano was there before: it keeps its district. Plateau is new: all of it.
    expect(named.areas).toEqual([{ path: ["Nigeria", "Kano", "Dala"] }, { path: ["Nigeria", "Plateau"] }]);
    expect(named.projectType).toBe("SMC");
    expect(named.stage).toBe("CONFIRMED");
    expect(named).not.toHaveProperty("organisationName");

    const whole = toEditDetails(d, start, { ...start, country: "ghana", places: "" });
    expect(whole.areas).toEqual([{ path: ["Ghana"] }]);
  });

  it("moves the events with the dates, and cuts what would fall outside them", () => {
    const at = (d) => Date.UTC(2027, 0, d, 12);
    const d = detail({
      activities: [
        { what: "Training", startDate: at(10), endDate: at(11) },
        { what: "Delivery", startDate: at(12), endDate: at(14) },
      ],
    });
    const start = draftOf(d);
    expect(toEditDetails(d, start, { ...start, start: "2027-01-20", end: "2027-01-22" }).activities).toEqual([
      { what: "Training", startDate: at(20), endDate: at(21) },
      { what: "Delivery", startDate: at(22), endDate: at(22) },
    ]);
    expect(toEditDetails(d, start, { ...start, name: "Other name" }).activities).toEqual(d.Campaign.activities);
  });

  it("uses the form's places when the campaign had none stored", () => {
    const d = detail({ projectType: undefined }, []);
    const start = draftOf(d);
    expect(toEditDetails(d, start, start).areas).toEqual([{ path: ["Nigeria"] }]);
    expect(toEditDetails(d, start, start).projectType).toBe("POLIO");
  });
});
