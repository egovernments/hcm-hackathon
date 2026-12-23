import {
  canPick,
  checkConnection,
  checkPrograms,
  checkStep,
  dayMs,
  daysBetween,
  deepest,
  diseaseGroups,
  emptyConnection,
  emptyDraft,
  filledEvents,
  hasStarted,
  ownEvent,
  pickDisease,
  pickEnd,
  pickStart,
  pickedCount,
  presetEvents,
  setLevel,
  stageNow,
  stageToSend,
  toConnection,
  toWindow,
  connectorErrorKey,
  toDetails,
  toPath,
  toPrograms,
  todayIso,
  typesFor,
} from "./addCampaign";
import { isoOf, toDay } from "../calendar-view/dates";

const TODAY = "2027-03-01";
const area = (key, path) => ({ key, name: path.split(" / ").pop(), path });
const draft = (over = {}) => ({ ...emptyDraft(), ...over });
const named = (ev) => ev.name || ev.key;

describe("master data", () => {
  it("lists disease groups and only the types of the chosen group", () => {
    expect(diseaseGroups().map((d) => d.code)).toEqual(
      expect.arrayContaining(["POLIO", "MALARIA", "NTD"]),
    );
    expect(typesFor("")).toEqual([]);
    expect(typesFor("MALARIA").map((x) => x.code)).toEqual(
      expect.arrayContaining(["SMC", "BEDNET", "IRS"]),
    );
    expect(typesFor("MALARIA").every((x) => x.disease === "MALARIA")).toBe(
      true,
    );
  });

  it("gives today as YYYY-MM-DD", () => {
    expect(todayIso(new Date(2027, 0, 5))).toBe("2027-01-05");
  });
});

describe("the draft", () => {
  it("keeps the type only when it belongs to the disease chosen", () => {
    const d = draft({ disease: "MALARIA", type: "SMC" });
    expect(pickDisease(d, "MALARIA").type).toBe("SMC");
    expect(pickDisease(d, "POLIO").type).toBe("");
  });

  it("clears an end before a new start, and ignores an end before the start", () => {
    expect(pickStart(draft({ end: "2027-04-01" }), "2027-04-10").end).toBe("");
    expect(pickStart(draft({ end: "2027-04-20" }), "2027-04-10").end).toBe(
      "2027-04-20",
    );
    const d = draft({ start: "2027-04-10" });
    expect(pickEnd(d, "2027-04-01")).toBe(d);
    expect(pickEnd(d, "2027-04-12").end).toBe("2027-04-12");
  });

  it("starts with three preset events and numbers new ones after them", () => {
    const evs = presetEvents();
    expect(evs.map((e) => e.key)).toEqual([
      "SHCC_AC_EVENT_PLANNING",
      "SHCC_AC_EVENT_TRAINING",
      "SHCC_AC_EVENT_DELIVERY",
    ]);
    expect(ownEvent(evs)).toEqual({
      id: 4,
      key: null,
      name: "",
      start: "",
      end: "",
    });
  });

  it("counts only events with something in them, and none while the table is closed", () => {
    const events = [
      ...presetEvents(),
      { ...ownEvent(presetEvents()), name: "Mop-up" },
    ];
    events[0].start = "2027-04-02";
    expect(filledEvents(draft({ events }))).toEqual([]);
    expect(
      filledEvents(draft({ events, showEvents: true })).map((e) => e.id),
    ).toEqual([1, 4]);
  });

  it("is Ongoing once the start date has passed, and is sent as CONFIRMED then", () => {
    const started = draft({ start: "2027-02-20", stage: "PLANNED" });
    expect(hasStarted(started, TODAY)).toBe(true);
    expect(stageNow(started, TODAY)).toBe("ONGOING");
    expect(stageToSend(started, TODAY)).toBe("CONFIRMED");
    const later = draft({ start: "2027-04-01", stage: "PLANNED" });
    expect(stageNow(later, TODAY)).toBe("PLANNED");
    expect(stageToSend(later, TODAY)).toBe("PLANNED");
  });

  it("counts days with both ends", () => {
    expect(daysBetween("2027-04-01", "2027-04-01")).toBe(1);
    expect(daysBetween("2027-02-27", "2027-03-02")).toBe(4);
  });
});

describe("boundaries by level", () => {
  const north = area("x/north", "X / North");
  const south = area("x/south", "X / South");
  const n1 = area("x/north/one", "X / North / One");
  const s1 = area("x/south/one", "X / South / One");

  it("drops what was picked under a boundary no longer picked", () => {
    const picks = [
      [north, south],
      [n1, s1],
    ];
    expect(setLevel(picks, 0, [north])).toEqual([[north], [n1]]);
    expect(setLevel(picks, 0, [])).toEqual([]);
  });

  it("keeps only the deepest picks as places, and counts every pick", () => {
    const picks = [[north, south], [n1]];
    expect(deepest(picks)).toEqual([south, n1]);
    expect(pickedCount(picks)).toBe(3);
  });

  it("splits a path", () => {
    expect(toPath("X / North / One")).toEqual(["X", "North", "One"]);
    expect(toPath("Nigeria / Bauchi / Itas/Gadau")).toEqual(["Nigeria", "Bauchi", "Itas/Gadau"]);
  });
});

describe("checkStep", () => {
  it("asks for disease and type", () => {
    expect(checkStep("type", draft(), TODAY)).toEqual({
      disease: ["SHCC_AC_ERR_DISEASE"],
      type: ["SHCC_AC_ERR_TYPE"],
    });
    expect(
      checkStep("type", draft({ disease: "POLIO", type: "POLIO" }), TODAY),
    ).toEqual({});
  });

  it("asks for dates in order", () => {
    expect(checkStep("when", draft(), TODAY)).toEqual({
      start: ["SHCC_AC_ERR_START"],
      end: ["SHCC_AC_ERR_END"],
    });
    expect(
      checkStep(
        "when",
        draft({ start: "2027-04-10", end: "2027-04-01" }),
        TODAY,
      ),
    ).toEqual({ end: ["SHCC_AC_ERR_END_BEFORE"] });
  });

  it("checks each event against the campaign dates", () => {
    const events = [
      {
        id: 1,
        key: "SHCC_AC_EVENT_TRAINING",
        name: "",
        start: "2027-04-01",
        end: "",
      },
      {
        id: 2,
        key: "SHCC_AC_EVENT_DELIVERY",
        name: "",
        start: "2027-04-05",
        end: "2027-04-03",
      },
      {
        id: 3,
        key: "SHCC_AC_EVENT_SUPERVISION",
        name: "",
        start: "2027-03-20",
        end: "2027-04-02",
      },
      { id: 4, key: null, name: "", start: "2027-04-02", end: "2027-04-03" },
    ];
    const e = checkStep(
      "when",
      draft({
        start: "2027-04-01",
        end: "2027-04-10",
        showEvents: true,
        events,
      }),
      TODAY,
      { eventName: named },
    );
    expect(e).toEqual({
      "ev-1": ["SHCC_AC_ERR_EVENT_DATES", { name: "SHCC_AC_EVENT_TRAINING" }],
      "ev-2": ["SHCC_AC_ERR_EVENT_END", { name: "SHCC_AC_EVENT_DELIVERY" }],
      "ev-3": [
        "SHCC_AC_ERR_EVENT_OUTSIDE",
        { name: "SHCC_AC_EVENT_SUPERVISION" },
      ],
      "ev-4": ["SHCC_AC_ERR_EVENT_NAME"],
    });
  });

  it("asks for a country, then a Level 1 boundary when the country lists them", () => {
    expect(checkStep("where", draft(), TODAY)).toEqual({
      country: ["SHCC_AC_ERR_COUNTRY"],
    });
    expect(
      checkStep("where", draft(), TODAY, { countryListed: false }),
    ).toEqual({ country: ["SHCC_AC_ERR_COUNTRY_TYPED"] });
    const d = draft({ country: { key: "x", name: "X" } });
    expect(checkStep("where", d, TODAY, { levelOne: true })).toEqual({
      "level-0": ["SHCC_AC_ERR_FIRST_LEVEL"],
    });
    expect(checkStep("where", d, TODAY, { levelOne: false })).toEqual({});
  });

  it("asks for a stage unless the campaign has started", () => {
    expect(checkStep("stage", draft({ start: "2027-04-01" }), TODAY)).toEqual({
      stage: ["SHCC_AC_ERR_STAGE"],
    });
    expect(checkStep("stage", draft({ start: "2027-02-01" }), TODAY)).toEqual(
      {},
    );
  });
});

describe("dates sent to the calendar", () => {
  it("come back as the same days on the calendar", () => {
    ["2027-01-01", "2027-03-28", "2027-10-31", "2027-12-31"].forEach((iso) => expect(isoOf(toDay(dayMs(iso)))).toBe(iso));
  });
});

describe("toDetails", () => {
  it("keeps the partner's name for the campaign, else names it after its type", () => {
    const d = draft({ disease: "POLIO", type: "POLIO", start: "2027-03-01", end: "2027-03-02", country: { key: "x", name: "X" } });
    const named = (name) => toDetails({ ...d, name }, { today: TODAY, eventName: () => "" }).campaignName;
    expect(named("  Polio round 1 ")).toBe("Polio round 1");
    expect(named("   ")).toBe("Polio vaccination");
  });

  it("names the campaign after its type and sends the deepest boundaries, organisation and events", () => {
    const events = presetEvents();
    events[0] = { ...events[0], start: "2027-04-01", end: "2027-04-02" };
    const d = draft({
      disease: "POLIO",
      type: "POLIO",
      start: "2027-04-01",
      end: "2027-04-10",
      showEvents: true,
      events,
      country: { key: "x", name: "X" },
      picks: [
        [area("x/north", "X / North")],
        [area("x/north/one", "X / North / One")],
      ],
      stage: "PLANNED",
    });
    const out = toDetails(d, {
      organisation: " Sample Org ",
      today: TODAY,
      eventName: () => "Training",
    });
    expect(out).toEqual({
      campaignName: expect.any(String),
      projectType: "POLIO",
      startDate: Date.UTC(2027, 3, 1, 12),
      endDate: Date.UTC(2027, 3, 10, 12),
      areas: [{ path: ["X", "North", "One"] }],
      sourceSystem: "MANUAL",
      stage: "PLANNED",
      organisationName: "Sample Org",
      activities: [
        {
          what: "Training",
          startDate: Date.UTC(2027, 3, 1, 12),
          endDate: Date.UTC(2027, 3, 2, 12),
        },
      ],
    });
    expect(out.campaignName).not.toBe("");
  });

  it("sends the whole country when no boundary is picked, and no organisation or events when there are none", () => {
    const out = toDetails(
      draft({
        type: "POLIO",
        start: "2027-02-01",
        end: "2027-04-10",
        country: { key: "", name: "X" },
      }),
      { today: TODAY, eventName: named },
    );
    expect(out.areas).toEqual([{ path: ["X"] }]);
    expect(out.stage).toBe("CONFIRMED");
    expect(out).not.toHaveProperty("organisationName");
    expect(out).not.toHaveProperty("activities");
  });
});

describe("another platform", () => {
  it("checks the sign-in by password or token", () => {
    expect(checkConnection(emptyConnection())).toEqual({
      url: ["SHCC_AC_ERR_URL"],
      username: ["SHCC_AC_ERR_USERNAME"],
      password: ["SHCC_AC_ERR_PASSWORD"],
    });
    expect(
      checkConnection({
        ...emptyConnection(),
        how: "token",
        url: "https://dhis2.example.org",
      }),
    ).toEqual({ token: ["SHCC_AC_ERR_TOKEN"] });
  });

  it("asks for an https:// address and a date window, by default this month to the end of the third month after", () => {
    const c = emptyConnection(new Date(2026, 11, 23));
    expect([c.from, c.to]).toEqual(["2026-12-01", "2027-03-31"]);
    const ok = { ...c, url: "https://dhis2.example.org", username: "me", password: "pw" };
    expect(checkConnection(ok)).toEqual({});
    expect(checkConnection({ ...ok, url: "http://dhis2.example.org" })).toEqual({ url: ["SHCC_AC_ERR_URL"] });
    expect(checkConnection({ ...ok, from: "", to: "" })).toEqual({ from: ["SHCC_AC_ERR_FROM"], to: ["SHCC_AC_ERR_TO"] });
    expect(checkConnection({ ...ok, from: "2027-01-10", to: "2027-01-09" })).toEqual({ to: ["SHCC_AC_ERR_END_BEFORE"] });
  });

  it("sends the window's days as midday UTC, the same calendar day in any time zone the service uses", () => {
    expect(toWindow({ from: "2026-12-20", to: "2026-12-31" })).toEqual({
      fromDate: Date.UTC(2026, 11, 20, 12),
      toDate: Date.UTC(2026, 11, 31, 12),
    });
  });

  it("names the service's connector errors, and leaves others to the service's message", () => {
    expect(connectorErrorKey({ code: "CONNECTOR_SIGN_IN_FAILED" })).toBe("SHCC_AC_ERR_SIGN_IN_FAILED");
    expect(connectorErrorKey({ code: "CONNECTOR_UNREACHABLE" })).toBe("SHCC_AC_ERR_UNREACHABLE");
    expect(connectorErrorKey({ code: "INVALID_CONNECTION" })).toBe("SHCC_AC_ERR_CONNECTION");
    expect(connectorErrorKey({ code: "SOMETHING_ELSE" })).toBeNull();
    expect(connectorErrorKey(undefined)).toBeNull();
  });

  it("sends a password sign-in or a token sign-in", () => {
    expect(
      toConnection({
        ...emptyConnection(),
        url: " https://a.example ",
        username: " me ",
        password: "pw",
      }),
    ).toEqual({ url: "https://a.example", username: "me", password: "pw" });
    expect(
      toConnection({
        ...emptyConnection(),
        how: "token",
        url: "https://a.example",
        token: " t ",
      }),
    ).toEqual({ url: "https://a.example", token: "t" });
  });

  it("lets programs be picked unless already on the calendar or failed", () => {
    expect(canPick({ action: "WOULD_ADD" })).toBe(true);
    expect(canPick({ action: "NEEDS_TYPE" })).toBe(true);
    expect(canPick({ action: "ALREADY_IN_CALENDAR" })).toBe(false);
    expect(canPick({ action: "FAILED" })).toBe(false);
  });

  it("asks for the type or dates a picked program needs, and sends them", () => {
    const found = [
      { programId: "a", action: "NEEDS_TYPE" },
      { programId: "b", action: "NEEDS_DATES" },
      { programId: "c", action: "WOULD_ADD" },
    ];
    expect(checkPrograms(found, ["a", "b"], {})).toEqual({
      a: ["SHCC_AC_ERR_PROGRAM_TYPE"],
      b: ["SHCC_AC_ERR_PROGRAM_DATES"],
    });
    expect(
      checkPrograms(found, ["b"], {
        b: { start: "2027-04-05", end: "2027-04-01" },
      }),
    ).toEqual({ b: ["SHCC_AC_ERR_END_BEFORE"] });
    const choices = {
      a: { campaignType: "SMC" },
      b: { start: "2027-04-01", end: "2027-04-05" },
    };
    expect(checkPrograms(found, ["a", "b", "c"], choices)).toEqual({});
    expect(toPrograms(found, ["a", "b", "c"], choices)).toEqual([
      { id: "a", campaignType: "SMC" },
      {
        id: "b",
        startDate: Date.UTC(2027, 3, 1, 12),
        endDate: Date.UTC(2027, 3, 5, 12),
      },
      { id: "c" },
    ]);
  });
});
