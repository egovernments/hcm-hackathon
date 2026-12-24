import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { loadDraft, saveDraft } from "../console/draftStore";
import { setToken, signOut } from "../console/session";
import SiteHeader from "./SiteHeader";

// The DIGIT Button as the tests' stand-in draws it, watched so a test can read its size.
jest.mock("@egovernments/digit-ui-components", () => {
  const digit = jest.requireActual("@egovernments/digit-ui-components");
  return { ...digit, Button: jest.fn(digit.Button) };
});
const { Button } = require("@egovernments/digit-ui-components");
const addButtonSize = () => Button.mock.calls.at(-1)[0].size;
const addButtonLabel = () => Button.mock.calls.at(-1)[0].label;

describe("SiteHeader", () => {
  beforeEach(() => Button.mockClear());

  it("links a signed-in partner to their own Home", () => {
    setToken("tok");
    render(<MemoryRouter><SiteHeader /></MemoryRouter>);
    expect(screen.getByRole("link", { name: "SHCC_CS_LOGO_HOME" })).toHaveAttribute("href", "/my");
    signOut();
  });

  it("links home and has one button, which starts adding a campaign without signing in", () => {
    render(
      <MemoryRouter>
        <SiteHeader />
        <Routes>
          <Route path="/add" element={<p>first questions</p>} />
          <Route path="*" element={null} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByRole("link", { name: "SHCC_HOME_LINK" })).toHaveAttribute("href", "/");
    expect(screen.getAllByRole("button")).toHaveLength(1);
    saveDraft({ start: "2099-03-01" }); // left behind by an earlier campaign
    fireEvent.click(screen.getByRole("button", { name: "SHCC_ADD_CAMPAIGN" }));
    expect(loadDraft()).toBeNull();
    expect(screen.getByText("first questions")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("draws the button medium with its whole label when it fits", () => {
    render(
      <MemoryRouter>
        <SiteHeader />
      </MemoryRouter>
    );
    expect(addButtonSize()).toBe("medium");
    expect(screen.getByRole("button", { name: "SHCC_ADD_CAMPAIGN" })).toBeInTheDocument();
  });

  it("steps down to the short label, then the small button, while the header is wider than the screen", () => {
    // The header overflows until the button is small.
    const widths = jest.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function width() {
      return this.id === "pl-top" && addButtonLabel() !== "SHCC_ADD_CAMPAIGN_WORD" ? 500 : 0;
    });
    render(
      <MemoryRouter>
        <SiteHeader />
      </MemoryRouter>
    );
    expect(addButtonSize()).toBe("small");
    expect(addButtonLabel()).toBe("SHCC_ADD_CAMPAIGN_WORD");
    // Named by its whole label all along.
    expect(screen.getByRole("button", { name: "SHCC_ADD_CAMPAIGN" })).toBeInTheDocument();
    expect(Button.mock.calls.map((c) => `${c[0].size} ${c[0].label}`)).toEqual(
      expect.arrayContaining(["medium SHCC_ADD_CAMPAIGN", "medium SHCC_ADD_CAMPAIGN_SHORT", "small SHCC_ADD_CAMPAIGN_SHORT", "small SHCC_ADD_CAMPAIGN_WORD"])
    );

    // A wider window: the largest is tried again, and kept once it fits.
    widths.mockReturnValue(0);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(addButtonSize()).toBe("medium");
    expect(screen.getByRole("button", { name: "SHCC_ADD_CAMPAIGN" })).toBeInTheDocument();
    widths.mockRestore();
  });

  it("measures again when the window gets narrower", () => {
    const widths = jest.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(0);
    render(
      <MemoryRouter>
        <SiteHeader />
      </MemoryRouter>
    );
    expect(addButtonSize()).toBe("medium");
    widths.mockImplementation(function width() {
      return this.id === "pl-top" && Button.mock.calls.at(-1)[0].label === "SHCC_ADD_CAMPAIGN" ? 500 : 0;
    });
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(addButtonLabel()).toBe("SHCC_ADD_CAMPAIGN_SHORT");
    expect(addButtonSize()).toBe("medium");
    widths.mockRestore();
  });

  it("stops at the small one-word button even if the header still overflows", () => {
    const widths = jest.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(500);
    render(
      <MemoryRouter>
        <SiteHeader />
      </MemoryRouter>
    );
    expect(addButtonSize()).toBe("small");
    expect(addButtonLabel()).toBe("SHCC_ADD_CAMPAIGN_WORD");
    widths.mockRestore();
  });
});
