import { act, fireEvent, screen } from "@testing-library/react";
import AddCampaignPage from "./AddCampaignPage";
import { loadDraft, saveDraft } from "./draftStore";
import { ME, renderAt } from "../../../tests/features/console/helpers";

jest.mock("./ManualForm", () => ({
  __esModule: true,
  default: ({ organisation, onBack }) => (
    <div>
      <p>manual for {organisation}</p>
      <button type="button" onClick={onBack}>
        back from manual
      </button>
    </div>
  ),
}));
jest.mock("./FileImport", () => ({
  __esModule: true,
  default: () => <p>upload a file</p>,
}));
jest.mock("./ConnectPlatform", () => ({
  __esModule: true,
  default: () => <p>connect a platform</p>,
}));

const open = () =>
  renderAt(<AddCampaignPage />, { path: "/my/add", context: { me: ME } });
const click = (name) => fireEvent.click(screen.getByRole("button", { name }));

describe("AddCampaignPage", () => {
  it("asks how to add, with three ways and a breadcrumb", () => {
    open();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "SHCC_AC_TITLE_START",
    );
    expect(
      screen.getAllByRole("radio").map((r) => r.closest("label").textContent),
    ).toEqual([
      expect.stringContaining("SHCC_AC_WAY_CONNECT"),
      expect.stringContaining("SHCC_AC_WAY_MANUAL"),
      expect.stringContaining("SHCC_AC_WAY_FILE"),
    ]);
    const crumbs = screen.getByRole("navigation", { name: "breadcrumb" });
    expect(crumbs).toHaveTextContent("SHCC_AC_CRUMB_HOME");
    expect(crumbs).toHaveTextContent("SHCC_AC_CRUMB_ADD");
  });

  it("asks for a choice first and moves focus to it", () => {
    jest.useFakeTimers();
    open();
    click("SHCC_AC_CONTINUE");
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_AC_ERR_WAY");
    act(() => jest.runAllTimers());
    expect(screen.getAllByRole("radio")[0]).toHaveFocus();
    fireEvent.click(screen.getAllByRole("radio")[1]);
    expect(screen.queryByRole("alert")).toBeNull();
    jest.useRealTimers();
  });

  it("opens the manual form with the partner's organisation, and comes back", () => {
    open();
    fireEvent.click(screen.getAllByRole("radio")[1]);
    click("SHCC_AC_CONTINUE");
    expect(
      screen.getByText(`manual for ${ME.organisation}`),
    ).toBeInTheDocument();
    click("back from manual");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "SHCC_AC_TITLE_START",
    );
  });

  it("opens a campaign started before signing in, and forgets it on the way back to the choices", () => {
    saveDraft({ start: "2099-03-01" });
    open();
    expect(screen.getByText(`manual for ${ME.organisation}`)).toBeInTheDocument();
    click("back from manual");
    expect(loadDraft()).toBeNull();
  });

  it("opens the platform flow", () => {
    open();
    fireEvent.click(screen.getAllByRole("radio")[0]);
    click("SHCC_AC_CONTINUE");
    expect(screen.getByText("connect a platform")).toBeInTheDocument();
  });

  it("opens the file upload", () => {
    open();
    fireEvent.click(screen.getAllByRole("radio")[2]);
    click("SHCC_AC_CONTINUE");
    expect(screen.getByText("upload a file")).toBeInTheDocument();
  });

  it("goes Home from the first screen", () => {
    open();
    click("SHCC_AC_BACK");
    expect(screen.getByTestId("where")).toHaveTextContent("/my");
  });
});
