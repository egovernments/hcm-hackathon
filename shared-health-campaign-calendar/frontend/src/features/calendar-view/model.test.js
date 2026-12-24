import { toDay } from "./dates";
import {
  boundariesCsv,
  countryColours,
  dayInRound,
  DIGIT_HCM_ORG,
  diseaseFor,
  diseaseOf,
  download,
  filterCampaigns,
  googleCalendarUrl,
  isRunningOn,
  outlookCalendarUrl,
  roundWord,
  runningOn,
  sourceFor,
  sourceOf,
  span,
  statusOf,
  titleOf,
  toIcs,
  toneOf,
} from "./model";

const d = toDay;
const campaign = (over = {}) => ({
  id: "c1",
  code: "NGA-1",
  name: "Polio round",
  countryKey: "NGA",
  disease: "polio",
  intervention: "nOPV2",
  organisation: "Org A",
  source: "hcm",
  stage: "confirmed",
  rounds: [{ s: d("2027-03-01"), e: d("2027-03-04") }],
  areas: ["Kano"],
  ...over,
});

describe("disease groups", () => {
  it.each([
    ["polio", ["nOPV2 round"]],
    ["polio", ["Polio NID"]],
    ["measles", ["MR vaccine"]],
    ["measles", ["Measles-rubella catch-up"]],
    ["vita", ["Vitamin A and deworming"]],
    ["malaria", ["LLIN-mz"]],
    ["malaria", ["SMC 2027"]],
    ["malaria", ["Bed nets (ITN)"]],
    ["ntd", ["Ivermectin and albendazole"]],
    ["ntd", ["Trachoma MDA"]],
    ["other", ["Cholera vaccination"]],
    ["other", [null, undefined]],
  ])("finds %s in %j", (expected, texts) => {
    expect(diseaseFor(...texts)).toBe(expected);
  });

  it("looks at every text it is given, arrays included", () => {
    expect(diseaseFor("HCM-1", ["Vitamin A"], ["child health"])).toBe("vita");
  });

  it("falls back to the other group for unknown keys", () => {
    expect(diseaseOf("polio").label).toBe("SHCC_DISEASE_POLIO");
    expect(diseaseOf("unknown").key).toBe("other");
  });
});

describe("sources", () => {
  it.each([
    ["", "hcm"],
    [undefined, "hcm"],
    ["HCM", "hcm"],
    ["dhis2", "dhis2"],
    ["COMMCARE", "commcare"],
    ["Reveal", "reveal"],
    ["MANUAL", "paper"],
    ["form", "paper"],
    ["SELF_REPORTED", "paper"],
    ["CSV", "spreadsheet"],
    ["AFRO", "other"],
  ])("reads sourceSystem %j as %s", (system, expected) => {
    expect(sourceFor(system)).toBe(expected);
  });

  it("labels sources and falls back to other", () => {
    expect(sourceOf("paper").label).toBe("SHCC_SOURCE_NAME_PAPER");
    expect(sourceOf("nope").key).toBe("other");
  });

  it("calls HCM rounds cycles", () => {
    expect(roundWord(campaign())).toBe("SHCC_CYCLE_N");
    expect(roundWord(campaign({ source: "dhis2" }))).toBe("SHCC_ROUND_N");
  });
});

describe("dates and status", () => {
  const twoRounds = campaign({
    rounds: [
      { s: d("2027-03-01"), e: d("2027-03-04") },
      { s: d("2027-04-01"), e: d("2027-04-04") },
    ],
  });

  it("spans from the first round to the last", () => {
    expect(span(twoRounds)).toEqual({ s: d("2027-03-01"), e: d("2027-04-04") });
  });

  it("is running only on the days of a round", () => {
    expect(isRunningOn(twoRounds, d("2027-03-02"))).toBe(true);
    expect(isRunningOn(twoRounds, d("2027-03-15"))).toBe(false);
    expect(runningOn([twoRounds, campaign({ id: "c2", rounds: [{ s: d("2027-05-01"), e: d("2027-05-02") }] })], d("2027-04-02"))).toHaveLength(1);
  });

  it("is completed after its last day, ongoing from its first, else the owner's stage", () => {
    expect(statusOf(twoRounds, d("2027-04-05"))).toBe("completed");
    expect(statusOf(twoRounds, d("2027-03-15"))).toBe("ongoing");
    expect(statusOf(twoRounds, d("2027-02-01"))).toBe("confirmed");
    expect(statusOf({ ...twoRounds, stage: "planned" }, d("2027-02-01"))).toBe("planned");
  });
});

describe("filterCampaigns", () => {
  const list = [
    campaign(),
    campaign({ id: "c2", name: "Bed nets", disease: "malaria", organisation: "Org B", source: "dhis2", countryKey: "KEN", areas: ["Turkana"] }),
    campaign({ id: "c3", name: "Measles", disease: "measles", organisation: "", source: "paper", areas: undefined }),
    campaign({ id: "c4", name: "Polio", organisation: "", source: "hcm" }),
  ];
  const ids = (filters, describe) => filterCampaigns(list, filters, describe).map((c) => c.id);

  it("keeps everything with no filters", () => {
    expect(ids()).toEqual(["c1", "c2", "c3", "c4"]);
  });

  it("filters by organisation, source, country and disease", () => {
    expect(ids({ organisations: ["Org B"] })).toEqual(["c2"]);
    expect(ids({ organisations: [""] })).toEqual(["c3"]);
    expect(ids({ organisations: [DIGIT_HCM_ORG] })).toEqual(["c4"]);
    expect(ids({ sources: ["hcm", "paper"] })).toEqual(["c1", "c3", "c4"]);
    expect(ids({ countries: ["KEN"] })).toEqual(["c2"]);
    expect(ids({ disease: "measles" })).toEqual(["c3"]);
  });

  it("searches names, areas, organisations and the given description, ignoring case", () => {
    expect(ids({ query: "  TURKANA " })).toEqual(["c2"]);
    expect(ids({ query: "org a" })).toEqual(["c1"]);
    expect(ids({ query: "kenya" }, (c) => (c.countryKey === "KEN" ? "Kenya" : ""))).toEqual(["c2"]);
    expect(ids({ query: "nothing like this" })).toEqual([]);
  });
});

describe("countryColours", () => {
  const today = d("2027-03-02");
  it("colours a country by the campaign running today, else the next, else the latest", () => {
    const colours = countryColours(
      [
        campaign({ id: "a", countryKey: "NGA", disease: "malaria", rounds: [{ s: d("2027-05-01"), e: d("2027-05-02") }] }),
        campaign({ id: "b", countryKey: "NGA", disease: "polio" }),
        campaign({ id: "c", countryKey: "KEN", disease: "measles", rounds: [{ s: d("2027-06-01"), e: d("2027-06-02") }] }),
        campaign({ id: "e", countryKey: "KEN", disease: "malaria", rounds: [{ s: d("2027-04-01"), e: d("2027-04-02") }] }),
        campaign({ id: "f", countryKey: "UGA", disease: "ntd", rounds: [{ s: d("2026-01-01"), e: d("2026-01-02") }] }),
      ],
      today
    );
    expect(colours.get("NGA")).toEqual({ colour: diseaseOf("polio").map, live: true });
    expect(colours.get("KEN")).toEqual({ colour: diseaseOf("malaria").map, live: false });
    expect(colours.get("UGA")).toEqual({ colour: diseaseOf("ntd").map, live: false });
  });
});

describe("what the cards say", () => {
  it("calls a campaign by its kind, or by its own name when the kind is not known", () => {
    expect(titleOf(campaign())).toBe("nOPV2");
    expect(titleOf(campaign({ intervention: "" }))).toBe("Polio round");
  });

  it("tags a day of a round as done, planned, ongoing today or confirmed", () => {
    const c = campaign();
    const [s, e] = [d("2027-03-01"), d("2027-03-04")];
    expect(toneOf(c, s, e, d("2027-03-10"))).toBe("done");
    expect(toneOf(campaign({ stage: "planned" }), s, e, d("2027-02-01"))).toBe("planned");
    expect(toneOf(c, d("2027-03-02"), e, d("2027-03-02"))).toBe("live");
    expect(toneOf(c, d("2027-03-03"), e, d("2027-03-02"))).toBe("confirmed");
  });

  it("says where a day falls in a round", () => {
    const t = (key, v) => (v ? `${key} ${v.n}/${v.total}` : key);
    expect(dayInRound(t, 5, 5, 5)).toBe("SHCC_ONE_DAY");
    expect(dayInRound(t, 5, 5, 9)).toBe("SHCC_STARTS_TODAY");
    expect(dayInRound(t, 9, 5, 9)).toBe("SHCC_ENDS_TODAY");
    expect(dayInRound(t, 7, 5, 9)).toBe("SHCC_DAY_N_OF 3/5");
  });
});

describe("boundariesCsv", () => {
  it("writes a file Excel opens: a byte-order mark, quoted cells, quotes doubled and CRLF lines", () => {
    const csv = boundariesCsv(["Campaign", "Boundary"], [["Polio", 'Kano "North"'], ["Polio", null]]);
    expect(csv).toBe('\uFEFF"Campaign","Boundary"\r\n"Polio","Kano ""North"""\r\n"Polio",""');
  });

  it("does not let a name run as a formula", () => {
    expect(boundariesCsv(["Boundary"], [["=1+1"], ["@home"], ["Jos-North"]])).toBe('\uFEFF"Boundary"\r\n"\'=1+1"\r\n"\'@home"\r\n"Jos-North"');
  });
});

describe("calendar exports", () => {
  const text = (c, i) => ({ title: `${c.name} ${i + 1}`, place: "Kano, Nigeria", body: "nOPV2; run by Org A, sample" });
  const twoRounds = campaign({
    rounds: [
      { s: d("2027-03-01"), e: d("2027-03-04") },
      { s: d("2027-04-01"), e: d("2027-04-01") },
    ],
  });

  it("writes one all-day event per round, escaping text", () => {
    const ics = toIcs([twoRounds], text, new Date("2026-12-22T10:00:00.000Z"));
    const lines = ics.split("\r\n");
    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(lines.filter((l) => l === "BEGIN:VEVENT")).toHaveLength(2);
    expect(lines).toContain("DTSTART;VALUE=DATE:20270301");
    expect(lines).toContain("DTEND;VALUE=DATE:20270305");
    expect(lines).toContain("DTEND;VALUE=DATE:20270402");
    expect(lines).toContain("DTSTAMP:20261222T100000Z");
    expect(lines).toContain("LOCATION:Kano\\, Nigeria");
    expect(lines).toContain("DESCRIPTION:nOPV2\\; run by Org A\\, sample");
    expect(lines[lines.length - 1]).toBe("END:VCALENDAR");
  });

  it("leaves out the location when there is none", () => {
    const ics = toIcs([campaign()], () => ({ title: "T", place: "", body: "B\nC" }));
    expect(ics).not.toContain("LOCATION");
    expect(ics).toContain("DESCRIPTION:B\\nC");
  });

  it("builds Google and Outlook links for one round", () => {
    const google = new URL(googleCalendarUrl(twoRounds, 1, text(twoRounds, 1)));
    expect(google.hostname).toBe("calendar.google.com");
    expect(google.searchParams.get("dates")).toBe("20270401/20270402");
    expect(google.searchParams.get("location")).toBe("Kano, Nigeria");

    const outlook = new URL(outlookCalendarUrl(twoRounds, 0, { ...text(twoRounds, 0), place: "" }));
    expect(outlook.searchParams.get("startdt")).toBe("2027-03-01");
    expect(outlook.searchParams.get("enddt")).toBe("2027-03-05");
    expect(outlook.searchParams.get("allday")).toBe("true");
    expect(outlook.searchParams.has("location")).toBe(false);
    expect(new URL(googleCalendarUrl(twoRounds, 0, { ...text(twoRounds, 0), place: "" })).searchParams.has("location")).toBe(false);
  });

  it("saves a file through a temporary link", () => {
    jest.useFakeTimers();
    URL.createObjectURL = jest.fn(() => "blob:1");
    URL.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    download("a.ics", "BEGIN", "text/calendar");
    expect(click).toHaveBeenCalled();
    expect(document.querySelector("a[download]")).toBeNull();
    jest.runAllTimers();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:1");
    click.mockRestore();
    jest.useRealTimers();
  });
});
