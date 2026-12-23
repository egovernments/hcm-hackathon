import { fireEvent, screen } from "@testing-library/react";
import AddCampaignPage from "./AddCampaignPage";
import { ME, renderAt } from "../../../tests/features/console/helpers";

jest.mock("./ManualForm", () => ({
  __esModule: true,
  default: ({ platform, organisation, onBack }) => (
    <div>
      <p data-testid="manual">{`${platform}:${organisation}`}</p>
      <button type="button" onClick={onBack}>
        back-from-form
      </button>
    </div>
  ),
}));
jest.mock("./FileImport", () => ({
  __esModule: true,
  default: ({ onBack }) => (
    <button type="button" onClick={onBack}>
      back-from-file
    </button>
  ),
}));

const open = (me = ME) => renderAt(<AddCampaignPage />, { path: "/my/add", context: { me } });
const choose = (name) => fireEvent.click(screen.getByRole("button", { name: new RegExp(name) }));

describe("AddCampaignPage", () => {
  it("offers the four ways to add a campaign", () => {
    open();
    expect(document.title).toBe("SHCC_CS_ADD_CAMPAIGN · SHCC_APP_TITLE");
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(screen.getAllByRole("button")).toHaveLength(4);
  });

  it("adds by hand, as the partner's organisation", () => {
    open();
    choose("SHCC_CS_METHOD_MANUAL");
    expect(screen.getByTestId("manual")).toHaveTextContent("MANUAL:Helping Hands");
    fireEvent.click(screen.getByRole("button", { name: "back-from-form" }));
    expect(screen.getByRole("heading", { name: "SHCC_CS_ADD_TITLE" })).toBeInTheDocument();
  });

  it("adds from a file", () => {
    open(null);
    choose("SHCC_CS_METHOD_FILE");
    fireEvent.click(screen.getByRole("button", { name: "back-from-file" }));
    expect(screen.getByRole("heading", { name: "SHCC_CS_ADD_TITLE" })).toBeInTheDocument();
  });

  it("says other platforms are not connected, and adds their campaigns by hand", () => {
    open(null);
    choose("SHCC_CS_METHOD_PLATFORM");
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_PLATFORM_NOT_CONNECTED");
    choose("SHCC_CS_PLATFORM_DHIS2");
    expect(screen.getByTestId("manual")).toHaveTextContent("DHIS2:");
    fireEvent.click(screen.getByRole("button", { name: "back-from-form" }));
    choose("SHCC_CS_METHOD_PLATFORM");
    choose("SHCC_CS_BACK");
    expect(screen.getByRole("heading", { name: "SHCC_CS_ADD_TITLE" })).toBeInTheDocument();
    choose("SHCC_CS_METHOD_MANUAL");
    expect(screen.getByTestId("manual")).toHaveTextContent("MANUAL:");
  });

  it("explains that HCM campaigns come from HCM Console", () => {
    window.globalConfigs = { getConfig: (key) => (key === "HCM_CONSOLE_URL" ? "https://hcm.example.org/console" : undefined) };
    open();
    choose("SHCC_CS_METHOD_HCM");
    expect(screen.getByRole("link", { name: /SHCC_CS_OPEN_HCM/ })).toHaveAttribute("href", "https://hcm.example.org/console");
    choose("SHCC_CS_BACK");
    expect(screen.getByRole("heading", { name: "SHCC_CS_ADD_TITLE" })).toBeInTheDocument();
  });

  it("says when HCM Console's address is not set", () => {
    open();
    choose("SHCC_CS_METHOD_HCM");
    expect(screen.getByText("SHCC_CS_HCM_NOT_SET")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /SHCC_CS_OPEN_HCM/ })).toBeNull();
  });
});
