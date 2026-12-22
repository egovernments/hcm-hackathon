/**
 * Sample campaigns for demos (CALENDAR_DATA_SOURCE: "sample"), from the design prototype.
 * Every organisation, campaign and date here is made up, and the page says so.
 * Dates are moved so the sample always sits around today: they were written for 22 Dec 2026.
 */
import { toDay, todayDay } from "./dates";

export const SAMPLE_ORGANISATIONS = [
  "Northbridge Health Alliance",
  "Riverbend Malaria Partnership",
  "Open Immunisation Trust",
  "Sahel Community Health Network",
  "Lakeshore Health Initiative",
  "Bright Futures Child Health Fund",
];
const [NHA, RMP, OIT, SCHN, LHI, BFCH] = SAMPLE_ORGANISATIONS;

const REPORTED = {
  "TCD-2026-MR": [
    ["2026-12-14", "2026-12-18", "Vaccination at health centres"],
    ["2026-12-19", "2026-12-25", "House-to-house vaccination"],
    ["2026-12-26", "2026-12-28", "Catch-up in villages that were missed"],
  ],
  "CMR-2027-VA": [
    ["2027-02-09", "2027-02-11", "Vitamin A at health centres and schools"],
    ["2027-02-12", "2027-02-13", "Outreach to villages far from a health centre"],
  ],
};

// [code, name, country, disease, intervention, organisation, source, stage, areas, rounds]
const ROWS = [
  ["NGA-2026-10", "nOPV2 sub-national round", "NGA", "polio", "nOPV2", OIT, "hcm", "confirmed", ["Kano", "Borno"], [["2026-10-17", "2026-10-20"], ["2026-11-14", "2026-11-17"]]],
  ["NGA-2027-01", "nOPV2 sub-national round", "NGA", "polio", "nOPV2", OIT, "hcm", "confirmed", ["Kano", "Katsina", "Sokoto"], [["2027-01-16", "2027-01-19"], ["2027-02-20", "2027-02-23"]]],
  ["NGA-2027-VA", "Child health week, vitamin A", "NGA", "vita", "Vitamin A and deworming", NHA, "dhis2", "planned", ["Kano", "Katsina"], [["2027-01-18", "2027-01-22"]]],
  ["NGA-2027-MR", "Measles-rubella catch-up", "NGA", "measles", "MR vaccine", LHI, "hcm", "planned", ["Borno", "Kebbi"], [["2027-03-08", "2027-03-17"]]],
  ["NGA-2027-ITN", "Bed net mass campaign", "NGA", "malaria", "Bed nets (ITN)", BFCH, "hcm", "confirmed", ["Sokoto", "Kebbi"], [["2027-04-12", "2027-04-25"]]],
  ["NGA-2026-LF", "LF and river blindness MDA", "NGA", "ntd", "Ivermectin and albendazole", RMP, "commcare", "confirmed", ["Zamfara", "Sokoto"], [["2026-12-07", "2026-12-30"]]],
  ["NGA-2027-SMC", "Seasonal malaria chemoprevention", "NGA", "malaria", "SMC", RMP, "hcm", "planned", ["Kano", "Katsina", "Zamfara"], [["2027-07-05", "2027-07-08"], ["2027-08-02", "2027-08-05"], ["2027-08-30", "2027-09-02"], ["2027-09-27", "2027-09-30"]]],
  ["TCD-2027-01", "nOPV2 sub-national round", "TCD", "polio", "nOPV2", OIT, "hcm", "confirmed", ["N'Djamena", "Mayo-Kebbi Est"], [["2027-01-11", "2027-01-14"], ["2027-02-15", "2027-02-18"]]],
  ["TCD-2027-DW", "School deworming", "TCD", "ntd", "Albendazole (deworming)", LHI, "reveal", "planned", ["N'Djamena", "Mayo-Kebbi Est"], [["2027-01-11", "2027-01-14"]]],
  ["TCD-2026-MR", "Measles outbreak response", "TCD", "measles", "Measles vaccine", LHI, "paper", "confirmed", ["Ouaddaï"], [["2026-12-14", "2026-12-28"]]],
  ["NER-2027-01", "bOPV sub-national round", "NER", "polio", "bOPV", OIT, "hcm", "confirmed", ["Maradi", "Zinder"], [["2027-01-25", "2027-01-28"], ["2027-02-22", "2027-02-25"], ["2027-03-22", "2027-03-25"]]],
  ["NER-2027-MR", "Measles-rubella campaign", "NER", "measles", "MR vaccine", LHI, "dhis2", "planned", ["Maradi", "Zinder", "Tahoua"], [["2027-02-01", "2027-02-10"]]],
  ["NER-2027-ITN", "Bed net campaign", "NER", "malaria", "Bed nets (ITN)", NHA, "hcm", "planned", ["Tahoua", "Dosso"], [["2027-05-03", "2027-05-16"]]],
  ["CMR-2027-01", "Far North nOPV2 round", "CMR", "polio", "nOPV2", OIT, "hcm", "confirmed", ["Maroua", "Mokolo", "Kousseri"], [["2027-02-08", "2027-02-11"], ["2027-03-08", "2027-03-11"]]],
  ["CMR-2027-MV", "Far North measles campaign", "CMR", "measles", "Measles vaccine", LHI, "hcm", "planned", ["Maroua", "Mokolo"], [["2027-02-15", "2027-02-24"]]],
  ["CMR-2027-VA", "Far North vitamin A", "CMR", "vita", "Vitamin A", NHA, "paper", "planned", ["Maroua", "Kousseri"], [["2027-02-09", "2027-02-13"]]],
  ["CMR-2027-ON", "Far North river blindness MDA", "CMR", "ntd", "Ivermectin", SCHN, "commcare", "planned", ["Maroua", "Mokolo"], [["2027-02-22", "2027-03-05"]]],
  ["CMR-2027-ITN", "Far North bed nets", "CMR", "malaria", "Bed nets (ITN)", RMP, "reveal", "planned", ["Mokolo", "Kousseri"], [["2027-03-15", "2027-03-28"]]],
  ["KEN-2027-01", "nOPV2 national round", "KEN", "polio", "nOPV2", OIT, "hcm", "confirmed", ["Turkana", "Garissa", "Mandera", "Nairobi"], [["2027-01-26", "2027-01-30"]]],
  ["KEN-2027-DW", "School deworming", "KEN", "ntd", "Praziquantel and albendazole", RMP, "dhis2", "planned", ["Turkana"], [["2027-03-15", "2027-03-19"]]],
  ["UGA-2027-01", "nOPV2 national round", "UGA", "polio", "nOPV2", OIT, "hcm", "confirmed", ["Kampala", "Arua", "Gulu", "Moroto"], [["2027-01-26", "2027-01-29"]]],
  ["UGA-2027-ITN", "Bed net universal coverage", "UGA", "malaria", "Bed nets (ITN)", BFCH, "hcm", "planned", ["Arua", "Gulu"], [["2027-06-07", "2027-06-20"]]],
  ["ETH-2026-11", "nOPV2 and bOPV round", "ETH", "polio", "nOPV2 and bOPV", LHI, "hcm", "confirmed", ["Somali", "Afar"], [["2026-11-21", "2026-11-24"], ["2026-12-19", "2026-12-22"]]],
  ["ETH-2027-TR", "Trachoma MDA", "ETH", "ntd", "Azithromycin", SCHN, "reveal", "planned", ["Amhara"], [["2027-02-15", "2027-02-28"]]],
  ["COD-2027-03", "nOPV2 sub-national round", "COD", "polio", "nOPV2", OIT, "hcm", "planned", ["Kinshasa", "Tshopo", "Kasaï"], [["2027-03-02", "2027-03-05"], ["2027-04-06", "2027-04-09"]]],
  ["COD-2027-MV", "Measles catch-up", "COD", "measles", "Measles vaccine", LHI, "dhis2", "confirmed", ["Kinshasa", "Tshopo"], [["2027-03-03", "2027-03-12"]]],
  ["TZA-2027-MR", "Measles-rubella campaign", "TZA", "measles", "MR vaccine", LHI, "hcm", "confirmed", ["Kinondoni", "Ilala", "Temeke"], [["2027-03-05", "2027-03-09"]]],
  ["TZA-2027-VA", "Vitamin A round", "TZA", "vita", "Vitamin A", NHA, "commcare", "planned", ["Kinondoni", "Ilala"], [["2027-03-07", "2027-03-11"]]],
  ["MOZ-2027-ITN", "Bed net campaign", "MOZ", "malaria", "Bed nets (ITN)", NHA, "hcm", "confirmed", ["Nampula", "Cabo Delgado"], [["2027-02-01", "2027-02-14"]]],
  ["MOZ-2027-R21", "Malaria vaccine introduction", "MOZ", "malaria", "R21 malaria vaccine", BFCH, "hcm", "planned", ["Nampula", "Zambézia"], [["2027-04-19", "2027-04-30"]]],
  ["BFA-2027-SMC", "Seasonal malaria chemoprevention", "BFA", "malaria", "SMC", RMP, "hcm", "planned", ["Centre", "Sahel", "Hauts-Bassins"], [["2027-06-28", "2027-07-01"], ["2027-07-26", "2027-07-29"], ["2027-08-23", "2027-08-26"], ["2027-09-20", "2027-09-23"]]],
  ["MLI-2027-01", "bOPV sub-national round", "MLI", "polio", "bOPV", OIT, "hcm", "confirmed", ["Bamako", "Mopti"], [["2027-01-04", "2027-01-07"]]],
  ["MLI-2027-MR", "Measles-rubella campaign", "MLI", "measles", "MR vaccine", LHI, "dhis2", "planned", ["Bamako", "Mopti"], [["2027-01-06", "2027-01-12"]]],
];

const WRITTEN_FOR = toDay("2026-12-22");

export const sampleCampaigns = (today = todayDay()) => {
  const shift = today - WRITTEN_FOR;
  const day = (iso) => toDay(iso) + shift;
  return ROWS.map(([code, name, countryKey, disease, intervention, organisation, source, stage, areas, rounds]) => ({
    id: `sample-${code}`,
    code,
    name,
    countryKey,
    disease,
    intervention,
    organisation,
    source,
    sourceSystem: source.toUpperCase(),
    stage,
    rounds: rounds.map(([s, e]) => ({ s: day(s), e: day(e) })),
    areas,
    areaCount: areas.length,
    campaignNumber: null,
    planUrl: null,
    sample: true,
    reported: REPORTED[code]?.map(([s, e, what]) => ({ s: day(s), e: day(e), what })),
  }));
};
