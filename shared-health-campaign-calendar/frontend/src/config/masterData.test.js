import fs from "fs";
import path from "path";
import Ajv from "ajv";
import { masterData } from "./masterData";
import { diseaseFor, diseaseForCode, diseaseForType, DISEASES, isShownStatus, sourceFor, SOURCES } from "../features/calendar-view/model";
import { mapCalendarCampaign } from "../features/calendar-view/mapCalendarCampaign";

const DIR = path.resolve(__dirname, "../../../master-data");
const LISTS = fs.readdirSync(DIR).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
const read = (file) => JSON.parse(fs.readFileSync(path.join(DIR, file), "utf8"));
const codes = (list) => masterData[list].map((r) => r.code);

describe("master-data", () => {
  it("has a schema for every list, and every list matches its schema", () => {
    const ajv = new Ajv({ allErrors: true });
    ajv.addKeyword("x-unique");
    expect(LISTS.length).toBeGreaterThanOrEqual(9);
    LISTS.forEach((name) => {
      const validate = ajv.compile(read(`schemas/${name}.schema.json`));
      const ok = validate(read(`${name}.json`));
      expect({ name, errors: ok ? null : validate.errors }).toEqual({ name, errors: null });
    });
  });

  it("keeps every code unique in its list, as each schema's x-unique says", () => {
    LISTS.forEach((name) => {
      const rows = read(`${name}.json`)[name];
      read(`schemas/${name}.schema.json`)["x-unique"].forEach((field) => {
        const values = rows.map((r) => r[field]);
        expect({ name, field, dupes: values.filter((v, i) => values.indexOf(v) !== i) }).toEqual({ name, field, dupes: [] });
      });
    });
  });

  it("links lists only to codes that exist", () => {
    const groups = codes("DiseaseGroups");
    masterData.CampaignTypes.forEach((t) => expect(groups).toContain(t.disease));
    const aliases = masterData.CampaignTypes.flatMap((t) => t.aliases);
    expect(new Set(aliases).size).toBe(aliases.length);
    const systems = masterData.Platforms.flatMap((p) => p.sourceSystems);
    expect(new Set(systems).size).toBe(systems.length);
    expect(groups).toContain("OTHER");
    expect(codes("Platforms")).toEqual(expect.arrayContaining(["HCM", "OTHER"]));
  });

  it("has the backend's campaign types and disease groups", () => {
    expect(codes("CampaignTypes")).toEqual(
      expect.arrayContaining(["SMC", "BEDNET", "IRS", "POLIO", "MEASLES_RUBELLA", "VITAMIN_A", "DEWORMING", "NTD_TRACHOMA", "CHOLERA"]),
    );
    expect(codes("DiseaseGroups")).toEqual(["POLIO", "MEASLES_RUBELLA", "MALARIA", "NTD", "VITAMIN_A", "OTHER"]);
  });
});

describe("the website reads master-data", () => {
  it("takes disease groups, names and colours from DiseaseGroups", () => {
    expect(DISEASES.map((d) => [d.key, d.code])).toEqual([
      ["polio", "POLIO"],
      ["measles", "MEASLES_RUBELLA"],
      ["malaria", "MALARIA"],
      ["ntd", "NTD"],
      ["vita", "VITAMIN_A"],
      ["other", "OTHER"],
    ]);
    expect(DISEASES[0]).toMatchObject({ label: "SHCC_DISEASE_POLIO", colour: "#1D6FB8", map: "#5aa9e6" });
  });

  it("maps type codes and their aliases, and the service's disease codes", () => {
    expect(diseaseForType("NTD_TRACHOMA")).toBe("ntd");
    expect(diseaseForType("llin")).toBe("malaria");
    expect(diseaseForType("UNKNOWN")).toBeNull();
    expect(diseaseForCode("vitamin_a")).toBe("vita");
    expect(diseaseForCode("")).toBeNull();
    expect(diseaseFor("Vitamin A and deworming")).toBe("vita");
    expect(diseaseFor("nothing known")).toBe("other");
  });

  it("prefers the service's disease code over the type and the name", () => {
    const base = { id: "1", startDate: "2027-01-01", endDate: "2027-01-02", campaignType: "SMC", campaignName: "Polio round" };
    expect(mapCalendarCampaign({ ...base, disease: "NTD" }).disease).toBe("ntd");
    expect(mapCalendarCampaign(base).disease).toBe("malaria");
  });

  it("takes platforms and their source systems from Platforms", () => {
    expect(SOURCES.map((s) => s.key)).toEqual(["hcm", "dhis2", "commcare", "reveal", "other", "paper"]);
    expect(sourceFor("")).toBe("hcm");
    expect(sourceFor("self_reported")).toBe("paper");
    expect(sourceFor("ODK")).toBe("other");
    // SPREADSHEET is in the list but switched off
    expect(sourceFor("CSV")).toBe("other");
  });

  it("hides the statuses CampaignStatuses keeps off the public calendar", () => {
    expect(isShownStatus("draft")).toBe(false);
    expect(isShownStatus("CANCELLED")).toBe(false);
    expect(isShownStatus("ACTIVE")).toBe(true);
    expect(isShownStatus(undefined)).toBe(true);
  });
});
