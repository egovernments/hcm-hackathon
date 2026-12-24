import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

jest.mock("../telemetry", () => ({
  needsConsentDecision: jest.fn(),
  setConsent: jest.fn(),
  usePageTracking: jest.fn(),
}));

const telemetry = require("../telemetry");
const ConsentBanner = require("./ConsentBanner").default;
const PublicShell = require("./PublicShell").default;
const PrivacyPage = require("../features/privacy/PrivacyPage").default;

describe("ConsentBanner", () => {
  beforeEach(() => jest.clearAllMocks());

  it("stays hidden when no decision is needed", () => {
    telemetry.needsConsentDecision.mockReturnValue(false);
    const { container } = render(<ConsentBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    ["SHCC_CONSENT_ACCEPT", true],
    ["SHCC_CONSENT_DECLINE", false],
  ])("records the choice from %s and hides", (button, granted) => {
    telemetry.needsConsentDecision.mockReturnValue(true);
    render(<ConsentBanner />);
    expect(screen.getByText("SHCC_CONSENT_TEXT")).toBeInTheDocument();

    fireEvent.click(screen.getByText(button));

    expect(telemetry.setConsent).toHaveBeenCalledWith(granted);
    expect(screen.queryByText("SHCC_CONSENT_TEXT")).not.toBeInTheDocument();
  });
});

describe("PublicShell", () => {
  it("shows Kalenda on every page, once", async () => {
    window.globalConfigs = { getConfig: (key) => (key === "ASSISTANT_URL" ? "/kalenda" : undefined) };
    await act(async () => {
      render(
        <MemoryRouter initialEntries={["/anything"]}>
          <Routes>
            <Route element={<PublicShell />}>
              <Route path="*" element={<p>page</p>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
    });
    expect(document.querySelectorAll("campaign-assistant")).toHaveLength(1);
    delete window.globalConfigs;
  });

  it("tracks pages and shows the consent banner under the page", async () => {
    telemetry.needsConsentDecision.mockReturnValue(true);
    await act(async () => {
      render(
        <MemoryRouter>
          <Routes>
            <Route element={<PublicShell />}>
              <Route path="/" element={<p>page</p>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
    });
    expect(screen.getByText("page")).toBeInTheDocument();
    expect(screen.getByText("SHCC_CONSENT_TEXT")).toBeInTheDocument();
    expect(telemetry.usePageTracking).toHaveBeenCalled();
  });
});

describe("PrivacyPage", () => {
  afterEach(() => {
    delete window.globalConfigs;
  });

  it("says analytics is used, with no switch, when it is always on", () => {
    render(
      <MemoryRouter>
        <PrivacyPage />
      </MemoryRouter>
    );
    expect(screen.getByText("SHCC_PRIVACY_BODY_ALWAYS")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows the current choice and changes it both ways when consent is required", () => {
    window.globalConfigs = { getConfig: (key) => (key === "TELEMETRY_REQUIRE_CONSENT" ? true : undefined) };
    render(
      <MemoryRouter>
        <PrivacyPage />
      </MemoryRouter>
    );
    expect(document.title).toBe("SHCC_PRIVACY_TITLE · SHCC_APP_TITLE");
    expect(screen.getByText("SHCC_PRIVACY_OFF")).toBeInTheDocument();
    fireEvent.click(screen.getByText("SHCC_CONSENT_ACCEPT"));
    expect(telemetry.setConsent).toHaveBeenLastCalledWith(true);
    expect(screen.getByText("SHCC_PRIVACY_ON")).toBeInTheDocument();
    fireEvent.click(screen.getByText("SHCC_CONSENT_DECLINE"));
    expect(telemetry.setConsent).toHaveBeenLastCalledWith(false);
    expect(screen.getByText("SHCC_BACK_HOME").getAttribute("href")).toBe("/");
  });
});
