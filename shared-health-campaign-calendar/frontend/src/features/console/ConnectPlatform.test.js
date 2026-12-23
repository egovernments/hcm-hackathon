import { fireEvent, screen, waitFor } from "@testing-library/react";
import ConnectPlatform from "./ConnectPlatform";
import { setToken } from "./session";
import { calendarApi } from "../../services/calendarApi";
import { track } from "../../telemetry";
import { renderAt } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({
  calendarApi: {
    listConnectors: jest.fn(),
    findOnPlatform: jest.fn(),
    publishFromPlatform: jest.fn(),
  },
}));
jest.mock("../../telemetry", () => ({
  track: jest.fn(),
  EVENTS: { CAMPAIGN_ADDED: "campaign_added" },
}));

const PLATFORMS = {
  Platforms: [
    { platform: "COMMCARE", supported: false },
    { platform: "DHIS2", supported: true },
    { platform: "REVEAL", supported: false },
  ],
};
const day = (d) => Date.UTC(2099, 2, d, 12);
const FOUND = {
  results: [
    {
      programId: "p1",
      programName: "SMC 2099",
      campaignName: "SMC 2099",
      action: "WOULD_ADD",
      startDate: day(1),
      endDate: day(5),
      areas: [["A"], ["B"]],
    },
    {
      programId: "p2",
      programName: "Nets 2099",
      action: "NEEDS_TYPE",
      typeChoices: ["BEDNET", "IRS"],
      startDate: day(1),
      endDate: day(5),
      areas: [],
    },
    {
      programId: "p3",
      programName: "Old round",
      action: "ALREADY_IN_CALENDAR",
      startDate: day(1),
      endDate: day(5),
      areas: [],
    },
  ],
};

const onBack = jest.fn();
const open = () =>
  renderAt(<ConnectPlatform onBack={onBack} />, { path: "/my/add" });
const click = (name) => fireEvent.click(screen.getByRole("button", { name }));
// Questions that must be answered say so after their label ("* (required)").
const field = (label) => screen.getByLabelText(new RegExp(`^${label}\\b`));
const typeIn = (label, value) =>
  fireEvent.change(field(label), { target: { value } });
// Only the errors (the "What We Read" card is an alert in the test stub too).
const alerts = () =>
  screen
    .queryAllByRole("alert")
    .filter((a) => a.classList.contains("ac-err"))
    .map((a) => a.textContent);
const signIn = () => {
  fireEvent.click(
    screen.getByRole("radio", { name: /SHCC_SOURCE_NAME_DHIS2/ }),
  );
  typeIn("SHCC_AC_URL", "https://dhis2.example.org");
  typeIn("SHCC_AC_USERNAME", "someone");
  typeIn("SHCC_AC_PASSWORD", "secret");
};

describe("ConnectPlatform", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setToken("tok");
    calendarApi.listConnectors.mockResolvedValue(PLATFORMS);
  });

  it("offers DHIS2, with CommCare and Reveal coming soon", async () => {
    open();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "SHCC_AC_TITLE_CONNECT",
    );
    expect(
      await screen.findByRole("radio", { name: /SHCC_SOURCE_NAME_DHIS2/ }),
    ).toBeEnabled();
    expect(
      screen.getByRole("radio", { name: /SHCC_SOURCE_NAME_COMMCARE/ }),
    ).toBeDisabled();
    expect(
      screen.getByRole("radio", { name: /SHCC_SOURCE_NAME_REVEAL/ }),
    ).toBeDisabled();
    expect(screen.getAllByText("SHCC_AC_COMING_SOON")).toHaveLength(2);
  });

  it("asks for the platform, then to find the campaigns first", async () => {
    open();
    await screen.findByRole("radio", { name: /SHCC_SOURCE_NAME_DHIS2/ });
    click("SHCC_AC_CONTINUE");
    expect(alerts()).toEqual(["SHCC_AC_ERR_REMOTE"]);
    fireEvent.click(
      screen.getByRole("radio", { name: /SHCC_SOURCE_NAME_DHIS2/ }),
    );
    expect(screen.getByText("SHCC_AC_SIGN_IN_TO")).toBeInTheDocument();
    click("SHCC_AC_CONTINUE");
    expect(alerts()).toEqual(["SHCC_AC_ERR_FIND"]);
  });

  it("checks the sign-in, by password or by token", async () => {
    open();
    fireEvent.click(
      await screen.findByRole("radio", { name: /SHCC_SOURCE_NAME_DHIS2/ }),
    );
    click("SHCC_AC_FIND");
    expect(alerts()).toEqual([
      "SHCC_AC_ERR_URL",
      "SHCC_AC_ERR_USERNAME",
      "SHCC_AC_ERR_PASSWORD",
    ]);
    fireEvent.click(screen.getByRole("radio", { name: "SHCC_AC_HOW_TOKEN" }));
    expect(screen.queryByLabelText("SHCC_AC_PASSWORD")).toBeNull();
    typeIn("SHCC_AC_URL", "https://dhis2.example.org");
    click("SHCC_AC_FIND");
    expect(alerts()).toEqual(["SHCC_AC_ERR_TOKEN"]);
    expect(calendarApi.findOnPlatform).not.toHaveBeenCalled();
  });

  it("says when the platform refuses the sign-in", async () => {
    calendarApi.findOnPlatform.mockRejectedValue(
      Object.assign(new Error("Wrong password"), {
        status: 400,
        code: "CONNECTOR_SIGN_IN_FAILED",
      }),
    );
    open();
    await screen.findByRole("radio", { name: /SHCC_SOURCE_NAME_DHIS2/ });
    signIn();
    click("SHCC_AC_FIND");
    // A known service error gets our own message, not the service's English text.
    expect(await screen.findByText("SHCC_AC_ERR_SIGN_IN_FAILED")).toBeInTheDocument();
    expect(screen.queryByText(/Wrong password/)).toBeNull();
  });

  it("finds campaigns, lets them be ticked, asks for a missing type, then publishes", async () => {
    calendarApi.findOnPlatform.mockResolvedValue(FOUND);
    calendarApi.publishFromPlatform.mockResolvedValue({
      results: [
        {
          programId: "p1",
          campaignName: "SMC 2099",
          campaignType: "SMC",
          action: "ADDED",
          campaignId: "c1",
        },
        {
          programId: "p2",
          campaignName: "Nets 2099",
          campaignType: "BEDNET",
          action: "ADDED",
          campaignId: "c2",
        },
      ],
    });
    open();
    await screen.findByRole("radio", { name: /SHCC_SOURCE_NAME_DHIS2/ });
    signIn();
    click("SHCC_AC_FIND");
    expect(await screen.findByText("SHCC_AC_FOUND_MANY")).toBeInTheDocument();
    expect(calendarApi.findOnPlatform).toHaveBeenCalledWith(
      "DHIS2",
      {
        Connection: {
          url: "https://dhis2.example.org",
          username: "someone",
          password: "secret",
        },
        fromDate: expect.any(Number),
        toDate: expect.any(Number),
      },
      "tok",
    );
    // The window's days go as midday UTC.
    const { fromDate, toDate } = calendarApi.findOnPlatform.mock.calls[0][1];
    expect(fromDate % 86400000).toBe(43200000);
    expect(toDate).toBeGreaterThan(fromDate);
    expect(calendarApi.publishFromPlatform).not.toHaveBeenCalled();

    expect(screen.getByRole("checkbox", { name: "Old round" })).toBeDisabled();
    // Once the campaigns are found, the main button publishes.
    expect(
      screen.queryByRole("button", { name: "SHCC_AC_CONTINUE" }),
    ).toBeNull();
    click("SHCC_AC_PUBLISH");
    expect(alerts()).toEqual(["SHCC_AC_ERR_PICKED"]);

    fireEvent.click(screen.getByRole("checkbox", { name: "SMC 2099" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Nets 2099" }));
    click("SHCC_AC_PUBLISH");
    expect(alerts()).toEqual(["SHCC_AC_ERR_PROGRAM_TYPE"]);
    fireEvent.change(screen.getByLabelText("SHCC_AC_TYPE_OF"), {
      target: { value: "0" },
    });
    click("SHCC_AC_PUBLISH");
    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent("/my/campaigns"),
    );
    // Publish sends the same window as Find.
    expect(calendarApi.publishFromPlatform.mock.calls[0][1]).toMatchObject({ fromDate, toDate });
    expect(calendarApi.publishFromPlatform.mock.calls[0][1].programs).toEqual([
      { id: "p1" },
      { id: "p2", campaignType: "BEDNET" },
    ]);
    expect(track).toHaveBeenCalledWith("campaign_added", {
      source: "dhis2",
      campaign_type: "SMC",
    });
    expect(track).toHaveBeenCalledTimes(2);
  });

  it("says when nothing was added, and goes back to the start", async () => {
    calendarApi.findOnPlatform.mockResolvedValue(FOUND);
    calendarApi.publishFromPlatform.mockResolvedValue({
      results: [{ programId: "p1", action: "FAILED" }],
    });
    open();
    await screen.findByRole("radio", { name: /SHCC_SOURCE_NAME_DHIS2/ });
    signIn();
    click("SHCC_AC_FIND");
    fireEvent.click(await screen.findByRole("checkbox", { name: "SMC 2099" }));
    click("SHCC_AC_PUBLISH");
    expect(await screen.findByText("SHCC_AC_ADD_FAILED_TITLE. SHCC_AC_PUBLISH_NONE")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "SMC 2099" })).toBeChecked();
    click("SHCC_AC_BACK");
    expect(onBack).toHaveBeenCalled();
  });

  it("tells the partner what is read from the platform", async () => {
    open();
    fireEvent.click(
      await screen.findByRole("radio", { name: /SHCC_SOURCE_NAME_DHIS2/ }),
    );
    expect(screen.getByText("SHCC_AC_SIGN_IN_LEAD")).toBeInTheDocument();
    expect(screen.getByText("SHCC_AC_WHAT_WE_READ")).toBeInTheDocument();
    expect(screen.getByText("SHCC_AC_WE_ONLY_READ")).toBeInTheDocument();
  });
});
