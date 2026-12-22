import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";

// Today is fixed, so the sample data (written for this day) sits where the tests expect it.
jest.mock("../../../src/features/calendar-view/dates", () => {
  const actual = jest.requireActual("../../../src/features/calendar-view/dates");
  return { ...actual, todayDay: () => actual.toDay("2026-12-22") };
});
jest.mock("../../../src/telemetry", () => ({
  track: jest.fn(),
  EVENTS: jest.requireActual("../../../src/telemetry/events").EVENTS,
}));

const { track, EVENTS } = require("../../../src/telemetry");
const { calendarApi } = require("../../../src/services/calendarApi");
const CalendarViewPage = require("../../../src/features/calendar-view/CalendarViewPage").default;

const square = (iso, name, x, y) => ({
  type: "Feature",
  properties: { iso, name },
  geometry: { type: "Polygon", coordinates: [[[x, y], [x, y + 4], [x + 4, y + 4], [x + 4, y], [x, y]]] },
});
const WORLD = {
  features: [square("NGA", "Nigeria", 4, 6), square("TCD", "Chad", 15, 10), square("ETH", "Ethiopia", 36, 6), square("KEN", "Kenya", 36, -2), square("MOZ", "Mozambique", 33, -18)],
};

// A 2D context that accepts every drawing call.
const fakeContext = () =>
  new Proxy(
    {},
    {
      get: (target, prop) => {
        if (!(prop in target)) target[prop] = prop === "createRadialGradient" ? () => ({ addColorStop: () => {} }) : jest.fn();
        return target[prop];
      },
      set: (target, prop, value) => {
        target[prop] = value;
        return true;
      },
    }
  );

const useSample = (sample = true) => {
  window.globalConfigs = {
    getConfig: (key) => ({ CALENDAR_DATA_SOURCE: sample ? "sample" : "api", HCM_CONSOLE_URL: "https://hcm.example.org" })[key],
  };
};

const renderPage = async (path = "/") => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let utils;
  await act(async () => {
    utils = render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/" element={<CalendarViewPage />} />
            <Route path="/campaigns/:campaignId" element={<CalendarViewPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
  });
  return utils;
};

const title = () => screen.getByRole("heading", { level: 2, name: (_, el) => el.classList.contains("hcal-title") });
const viewButton = (label) => within(screen.getByRole("radiogroup", { name: "SHCC_VIEW" })).getByRole("radio", { name: label });

beforeEach(() => {
  useSample(true);
  track.mockClear();
  global.fetch = jest.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(WORLD) }));
  HTMLCanvasElement.prototype.getContext = jest.fn(() => fakeContext());
  window.matchMedia = jest.fn(() => ({ matches: false }));
});

afterEach(() => {
  delete global.fetch;
  jest.restoreAllMocks();
});

describe("calendar view with sample data", () => {
  it("shows the header, the hero numbers and the sample note", async () => {
    await renderPage();
    expect(screen.getByRole("img", { name: "DIGIT" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "SHCC_HERO_TITLE" })).toBeInTheDocument();
    expect(screen.getByText("SHCC_SAMPLE_NOTE")).toBeInTheDocument();
    const stats = screen.getByText("SHCC_STAT_CAMPAIGNS").closest("div");
    expect(Number(within(stats).getByRole("definition").textContent)).toBeGreaterThan(30);
    expect(screen.queryByText("SHCC_NAV_ADD_CAMPAIGN")).not.toBeInTheDocument();
    expect(screen.getByText("SHCC_NAV_PRIVACY").closest("a")).toHaveAttribute("href", "/privacy");
    expect(document.title).toBe("SHCC_APP_TITLE");
  });

  it("opens on this month with the campaigns that run in it", async () => {
    await renderPage();
    expect(title()).toHaveTextContent("December 2026");
    expect(screen.getAllByRole("button", { name: /^Measles outbreak response/ }).length).toBeGreaterThan(0);
  });

  it("moves between months, back to today, and through every view", async () => {
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_NEXT" }));
    expect(title()).toHaveTextContent("January 2027");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_PREVIOUS" }));
    fireEvent.click(screen.getByRole("button", { name: "SHCC_PREVIOUS" }));
    expect(title()).toHaveTextContent("November 2026");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_TODAY" }));
    expect(title()).toHaveTextContent("December 2026");

    fireEvent.click(viewButton("SHCC_VIEW_DAY"));
    expect(title()).toHaveTextContent(/^Tuesday.*(22 December|December 22),? 2026$/);
    expect(screen.getByText("SHCC_RUNNING_TODAY", { selector: "h2" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_NEXT" }));
    expect(title()).toHaveTextContent(/23 December|December 23/);

    fireEvent.click(viewButton("SHCC_VIEW_WEEK"));
    expect(screen.getAllByText("SHCC_STATUS_CONFIRMED").length + screen.getAllByText("SHCC_TONE_RUNNING_NOW").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "SHCC_NEXT" }));

    fireEvent.click(viewButton("SHCC_VIEW_YEAR"));
    expect(title()).toHaveTextContent("2026");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_NEXT" }));
    expect(title()).toHaveTextContent("2027");

    fireEvent.click(viewButton("SHCC_VIEW_TIMELINE"));
    expect(screen.getByRole("region", { name: "SHCC_VIEW_TIMELINE" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_NEXT" }));

    expect(track).toHaveBeenCalledWith(EVENTS.CALENDAR_VIEW_CHANGED, { view: "timeline" });
  });

  it("answers the keyboard shortcuts", async () => {
    await renderPage();
    const key = (k, extra = {}) => fireEvent.keyDown(window, { key: k, ...extra });
    key("d");
    expect(viewButton("SHCC_VIEW_DAY")).toHaveAttribute("aria-checked", "true");
    key("ArrowRight");
    expect(title()).toHaveTextContent(/23 December|December 23/);
    key("ArrowLeft");
    key("ArrowLeft");
    expect(title()).toHaveTextContent(/21 December|December 21/);
    key("t");
    expect(title()).toHaveTextContent(/22 December|December 22/);
    key("w");
    key("y");
    key("l");
    key("m");
    expect(viewButton("SHCC_VIEW_MONTH")).toHaveAttribute("aria-checked", "true");
    key("k", { ctrlKey: true });
    expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: "SHCC_SEARCH_PLACEHOLDER" }));
    fireEvent.keyDown(document.activeElement, { key: "d" });
    expect(viewButton("SHCC_VIEW_MONTH")).toHaveAttribute("aria-checked", "true");
    key("Escape");
  });

  it("filters by disease, search, organisation, source and country, and clears them", async () => {
    await renderPage();
    const pill = (name) => screen.getByRole("button", { name: new RegExp(`^${name}\\s*\\d+$`) });
    fireEvent.click(pill("SHCC_DISEASE_MALARIA_SHORT"));
    expect(pill("SHCC_DISEASE_MALARIA_SHORT")).toHaveAttribute("aria-pressed", "true");
    expect(track).toHaveBeenCalledWith(EVENTS.FILTER_APPLIED, { filter_type: "disease", filter_value: "malaria" });
    fireEvent.click(screen.getByText("SHCC_CLEAR_ALL_FILTERS"));
    expect(pill("SHCC_ALL")).toHaveAttribute("aria-pressed", "true");

    fireEvent.change(screen.getByRole("searchbox", { name: "SHCC_SEARCH_PLACEHOLDER" }), { target: { value: "no such campaign" } });
    expect(screen.getByText("SHCC_NO_MATCH")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "December 2026" })).toBeInTheDocument();
    fireEvent.click(screen.getByText("SHCC_CLEAR_FILTERS"));
    expect(screen.queryByText("SHCC_NO_MATCH")).not.toBeInTheDocument();

    const filters = screen.getByRole("complementary", { name: "SHCC_FILTERS" });
    fireEvent.click(within(filters).getByLabelText(/Open Immunisation Trust/));
    expect(track).toHaveBeenCalledWith(EVENTS.FILTER_APPLIED, { filter_type: "organisation" });
    fireEvent.click(within(filters).getAllByText("SHCC_CLEAR")[0]);

    fireEvent.click(within(filters).getByLabelText(/SHCC_SOURCE_NAME_PAPER/));
    expect(track).toHaveBeenCalledWith(EVENTS.FILTER_APPLIED, { filter_type: "source", filter_value: "paper" });
    fireEvent.click(within(filters).getByLabelText(/SHCC_SOURCE_NAME_PAPER/));
    fireEvent.click(within(filters).getByLabelText(/SHCC_SOURCE_NAME_DHIS2/));
    fireEvent.click(within(filters).getAllByText("SHCC_CLEAR")[0]);

    fireEvent.change(screen.getByLabelText("SHCC_FILTER_COUNTRY"), { target: { value: "TCD" } });
    expect(track).toHaveBeenCalledWith(EVENTS.COUNTRY_SELECTED, { country_code: "TCD" });
    expect(screen.getByText("SHCC_SHOWING_COUNTRY")).toBeInTheDocument();
    fireEvent.click(screen.getByText("SHCC_SHOW_ALL_COUNTRIES"));
    expect(screen.queryByText("SHCC_SHOWING_COUNTRY")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("SHCC_FILTER_COUNTRY"), { target: { value: "KEN" } });
    fireEvent.click(within(filters).getByText("SHCC_CLEAR"));
    fireEvent.change(screen.getByLabelText("SHCC_FILTER_COUNTRY"), { target: { value: "" } });
  });

  it("finds a country by name under the globe", async () => {
    await renderPage();
    const box = screen.getByLabelText("SHCC_FIND_COUNTRY");
    fireEvent.change(box, { target: { value: "zzz" } });
    expect(screen.getByText("SHCC_NO_COUNTRY_MATCHES")).toBeInTheDocument();
    fireEvent.change(box, { target: { value: "ken" } });
    const option = await screen.findByRole("button", { name: /Kenya/ });
    fireEvent.mouseEnter(option);
    fireEvent.focus(option);
    fireEvent.blur(option);
    fireEvent.mouseLeave(option);
    fireEvent.click(option);
    expect(screen.getByLabelText("SHCC_FILTER_COUNTRY")).toHaveValue("KEN");
    fireEvent.change(box, { target: { value: "chad" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(screen.getByLabelText("SHCC_FILTER_COUNTRY")).toHaveValue("TCD");
    fireEvent.change(box, { target: { value: "x" } });
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box).toHaveValue("");
  });

  it("opens a campaign's details and adds it to a calendar", async () => {
    const open = jest.spyOn(window, "open").mockImplementation(() => null);
    URL.createObjectURL = jest.fn(() => "blob:1");
    URL.revokeObjectURL = jest.fn();
    jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await renderPage();

    const card = screen.getAllByRole("button", { name: /^nOPV2 and bOPV round/ })[0];
    card.focus();
    fireEvent.click(card);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "nOPV2 and bOPV round" })).toBeInTheDocument();
    expect(within(dialog).getAllByText("SHCC_CYCLE_N").length).toBeGreaterThan(1);
    expect(within(dialog).getByText(/Somali, Afar/)).toBeInTheDocument();
    expect(track).toHaveBeenCalledWith(EVENTS.CAMPAIGN_VIEWED, expect.objectContaining({ source: "hcm", campaign_type: "polio" }));
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "SHCC_CLOSE" }));
    expect(document.documentElement.style.overflow).toBe("hidden");

    fireEvent.click(within(dialog).getByText("SHCC_ADD_TO_CALENDAR"));
    expect(within(dialog).getByText("SHCC_ADD_ONE_ROUND_NOTE")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("menuitem", { name: /SHCC_GOOGLE_CALENDAR/ }));
    expect(open.mock.calls[0][0]).toMatch(/^https:\/\/calendar\.google\.com\//);
    expect(track).toHaveBeenCalledWith(EVENTS.CALENDAR_LINK_OPENED, expect.objectContaining({ provider: "google" }));

    fireEvent.click(within(dialog).getByText("SHCC_ADD_TO_CALENDAR"));
    fireEvent.click(within(dialog).getByRole("menuitem", { name: /SHCC_OUTLOOK/ }));
    expect(open.mock.calls[1][0]).toMatch(/^https:\/\/outlook\.live\.com\//);

    fireEvent.click(within(dialog).getByText("SHCC_ADD_TO_CALENDAR"));
    fireEvent.click(within(dialog).getByRole("menuitem", { name: /SHCC_ICS_ALL_ROUNDS/ }));
    expect(URL.createObjectURL).toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("SHCC_ICS_DONE");

    fireEvent.click(within(dialog).getByText("SHCC_ADD_TO_CALENDAR"));
    fireEvent.mouseDown(document.body);
    expect(within(dialog).queryByRole("menu")).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(card);
  });

  it("signs up for emails about the campaign's country, and says so when the service cannot", async () => {
    const unknown = Object.assign(new Error("No area"), { status: 404 });
    const follow = jest
      .spyOn(calendarApi, "subscribeToArea")
      .mockRejectedValueOnce(new Error("down"))
      .mockRejectedValueOnce(unknown)
      .mockResolvedValueOnce({ message: "sent" });
    await renderPage();
    fireEvent.click(screen.getAllByRole("button", { name: /^Measles outbreak response/ })[0]);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Vaccination at health centres")).toBeInTheDocument();
    expect(within(dialog).queryByText(/SHCC_OPEN_IN/)).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByText("SHCC_FOLLOW"));
    expect(within(dialog).getByText("SHCC_FOLLOW_HELP")).toBeInTheDocument();
    const email = within(dialog).getByLabelText("SHCC_FOLLOW_EMAIL");
    fireEvent.change(email, { target: { value: "not an email" } });
    fireEvent.submit(email.closest("form"));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("SHCC_FOLLOW_EMAIL_INVALID");
    fireEvent.change(email, { target: { value: "someone@example.org" } });
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.submit(email.closest("form"));
    });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("SHCC_FOLLOW_FAILED");
    await act(async () => {
      fireEvent.submit(within(dialog).getByLabelText("SHCC_FOLLOW_EMAIL").closest("form"));
    });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("SHCC_FOLLOW_AREA_UNKNOWN");
    await act(async () => {
      fireEvent.submit(within(dialog).getByLabelText("SHCC_FOLLOW_EMAIL").closest("form"));
    });
    expect(follow).toHaveBeenLastCalledWith("someone@example.org", "Chad");
    expect(within(dialog).getByText("SHCC_FOLLOW_CHECK_EMAIL")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("SHCC_FOLLOW_DONE");
    expect(track).toHaveBeenCalledWith(EVENTS.SUBSCRIPTION_CREATED, { scope: "area" });

    fireEvent.click(screen.getByRole("button", { name: "SHCC_CLOSE" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes the follow form and the menu with Escape before the panel", async () => {
    await renderPage();
    fireEvent.click(screen.getAllByRole("button", { name: /^Measles outbreak response/ })[0]);
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByText("SHCC_FOLLOW"));
    fireEvent.keyDown(within(dialog).getByLabelText("SHCC_FOLLOW_EMAIL"), { key: "Escape" });
    expect(within(dialog).queryByLabelText("SHCC_FOLLOW_EMAIL")).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByText("SHCC_FOLLOW"));
    fireEvent.click(within(dialog).getByText("SHCC_CANCEL"));
    fireEvent.click(within(dialog).getByText("SHCC_FOLLOW"));
    fireEvent.click(within(dialog).getByText("SHCC_FOLLOW", { selector: ".hcal-act *, .hcal-act" }));
    fireEvent.click(document.querySelector(".hcal-scrim"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a hover card over month cards, and opens days and weeks", async () => {
    await renderPage();
    const card = screen.getAllByRole("button", { name: /^Measles outbreak response/ })[0];
    fireEvent.mouseEnter(card, { clientX: 100, clientY: 100 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("Measles outbreak response");
    fireEvent.mouseMove(card, { clientX: 120, clientY: 900 });
    fireEvent.mouseLeave(card);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: /SHCC_OPEN_WEEK_OF/ })[0]);
    expect(viewButton("SHCC_VIEW_WEEK")).toHaveAttribute("aria-checked", "true");
    fireEvent.click(viewButton("SHCC_VIEW_MONTH"));
    fireEvent.click(screen.getAllByRole("button", { name: /^Tuesday [A-Za-z]+ \d+$|^Tuesday \d+ [A-Za-z]+$/ })[0]);
    expect(viewButton("SHCC_VIEW_DAY")).toHaveAttribute("aria-checked", "true");
  });

  it("goes from the year to a day, and from an empty day to the next campaign", async () => {
    await renderPage();
    fireEvent.click(viewButton("SHCC_VIEW_YEAR"));
    fireEvent.click(screen.getByRole("button", { name: /^1 August:/ }));
    expect(viewButton("SHCC_VIEW_DAY")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("SHCC_NONE_ON_DAY")).toBeInTheDocument();
    fireEvent.click(screen.getByText("SHCC_GO_TO_NEXT"));
    expect(screen.queryByText("SHCC_NONE_ON_DAY")).not.toBeInTheDocument();
    fireEvent.click(document.querySelector(".hcal-card"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("uses the mini month to pick days and change months", async () => {
    await renderPage();
    const side = screen.getByRole("complementary", { name: "SHCC_FILTERS" });
    fireEvent.click(within(side).getByRole("button", { name: "SHCC_NEXT_MONTH" }));
    expect(within(side).getByText("January 2027")).toBeInTheDocument();
    fireEvent.click(within(side).getByRole("button", { name: "SHCC_PREVIOUS_MONTH" }));
    fireEvent.click(within(side).getByRole("button", { name: "SHCC_PREVIOUS_MONTH" }));
    expect(within(side).getByText("November 2026")).toBeInTheDocument();
    fireEvent.click(viewButton("SHCC_VIEW_YEAR"));
    fireEvent.click(within(side).getAllByRole("button", { name: /^10 November 2026/ })[0]);
    expect(viewButton("SHCC_VIEW_DAY")).toHaveAttribute("aria-checked", "true");
    expect(title()).toHaveTextContent(/10 November|November 10/);
  });

  it("opens the timeline's campaigns and shows their hover cards", async () => {
    await renderPage();
    fireEvent.click(viewButton("SHCC_VIEW_TIMELINE"));
    const bar = screen.getAllByRole("button", { name: /^Seasonal malaria chemoprevention, SHCC_ROUND_N/ })[0];
    fireEvent.mouseEnter(bar, { clientX: 10, clientY: 10 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("SHCC_N_ROUNDS");
    fireEvent.mouseLeave(bar);
    fireEvent.click(bar);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("pauses and turns the globe, and turns it with pointer and trackpad", async () => {
    await renderPage();
    const pause = await screen.findByRole("button", { name: "SHCC_GLOBE_PAUSE" });
    fireEvent.click(pause);
    expect(screen.getByRole("button", { name: "SHCC_GLOBE_PLAY" })).toHaveAttribute("aria-pressed", "true");
    const canvas = document.querySelector(".hcal-globe-cv");
    await waitFor(() => expect(HTMLCanvasElement.prototype.getContext).toHaveBeenCalled());
    canvas.setPointerCapture = jest.fn();
    fireEvent.pointerDown(canvas, { clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 40, clientY: 10 });
    fireEvent.pointerUp(canvas, { clientX: 40, clientY: 10 });
    fireEvent.pointerDown(canvas, { clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 0, clientY: 0 });
    fireEvent.pointerMove(canvas, { clientX: 5, clientY: 5 });
    fireEvent.pointerLeave(canvas);
    fireEvent.wheel(canvas, { deltaX: 12, deltaY: 3, deltaMode: 0 });
    fireEvent.wheel(canvas, { deltaX: 0, deltaY: 100, deltaMode: 0 });
    fireEvent.wheel(canvas, { deltaX: 3, deltaY: 3, ctrlKey: true });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(canvas).toBeInTheDocument();
  });
});

describe("calendar view with the calendar service", () => {
  const apiCampaign = {
    id: "uuid-1",
    sourceSystem: "HCM",
    campaignNumber: "CMP-1",
    campaignName: "Bednet campaign",
    projectType: "LLIN_MZ",
    campaignType: "BEDNET",
    campaignTypeName: "Bednet (LLIN) distribution",
    organisationName: "Org A",
    stage: "CONFIRMED",
    country: "mozambique",
    status: "PLANNED",
    startDate: new Date(2026, 11, 20).getTime(),
    endDate: new Date(2026, 11, 30).getTime(),
    boundaryCount: 2,
  };

  beforeEach(() => useSample(false));

  it("loads campaigns, opens a linked campaign and loads its areas", async () => {
    jest.spyOn(calendarApi, "searchCampaigns").mockResolvedValue({ Campaigns: [apiCampaign], totalCount: 1 });
    jest.spyOn(calendarApi, "getCampaign").mockResolvedValue({ areas: ["Nampula"] });
    await renderPage("/campaigns/uuid-1");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Bednet campaign" })).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByText(/Nampula/)).toBeInTheDocument());
    expect(within(dialog).getByText("SHCC_OPEN_IN").closest("a")).toHaveAttribute(
      "href",
      "https://hcm.example.org/employee/campaign/view-details?campaignNumber=CMP-1"
    );
    expect(screen.queryByText("SHCC_SAMPLE_NOTE")).not.toBeInTheDocument();
  });

  it("shows the number of areas when their names are not available", async () => {
    jest.spyOn(calendarApi, "searchCampaigns").mockResolvedValue({ Campaigns: [{ ...apiCampaign, sourceSystem: "DHIS2", planUrl: "https://plan.example.org" }], totalCount: 1 });
    jest.spyOn(calendarApi, "getCampaign").mockResolvedValue({});
    await renderPage("/campaigns/uuid-1");
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByText(/SHCC_N_AREAS/)).toBeInTheDocument());
    expect(within(dialog).getByText("SHCC_OPEN_IN").closest("a")).toHaveAttribute("href", "https://plan.example.org");
    expect(within(dialog).getByText("SHCC_INSIDE_DATES_ONLY")).toBeInTheDocument();
  });

  it("ignores a link to a campaign that is not in the calendar", async () => {
    jest.spyOn(calendarApi, "searchCampaigns").mockResolvedValue({ Campaigns: [apiCampaign], totalCount: 1 });
    await renderPage("/campaigns/missing");
    await screen.findAllByText("Bednet campaign");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says when the service fails, and tries again", async () => {
    const search = jest.spyOn(calendarApi, "searchCampaigns").mockRejectedValueOnce(new Error("down")).mockResolvedValue({ Campaigns: [], totalCount: 0 });
    await renderPage();
    expect(await screen.findByText("SHCC_LOAD_FAILED")).toBeInTheDocument();
    // The dates stay on screen, like any calendar.
    expect(screen.getByRole("region", { name: "December 2026" })).toBeInTheDocument();
    fireEvent.click(screen.getByText("SHCC_TRY_AGAIN"));
    expect(await screen.findByText("SHCC_NONE_SHARED")).toBeInTheDocument();
    expect(search).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("region", { name: "December 2026" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Tuesday/ }).length).toBeGreaterThan(3);
    for (const view of ["SHCC_VIEW_WEEK", "SHCC_VIEW_DAY", "SHCC_VIEW_YEAR", "SHCC_VIEW_TIMELINE"]) {
      fireEvent.click(viewButton(view));
      expect(screen.getByText("SHCC_NONE_SHARED")).toBeInTheDocument();
    }
    expect(screen.getByRole("region", { name: "SHCC_VIEW_TIMELINE" })).toBeInTheDocument();
  });

  it("names countries even before the world map is ready", async () => {
    global.fetch = jest.fn(() => Promise.resolve({ ok: false, statusText: "Not Found" }));
    jest.spyOn(calendarApi, "searchCampaigns").mockResolvedValue({ Campaigns: [apiCampaign], totalCount: 1 });
    await renderPage();
    await screen.findAllByText("Bednet campaign");
    expect(screen.getByLabelText("SHCC_FILTER_COUNTRY")).toHaveTextContent("Mozambique");
  });
});
