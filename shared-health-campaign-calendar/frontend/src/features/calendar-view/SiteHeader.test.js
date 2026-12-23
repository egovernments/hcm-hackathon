import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import SiteHeader from "./SiteHeader";

// The DIGIT Button as the tests' stand-in draws it, watched so a test can read its size.
jest.mock("@egovernments/digit-ui-components", () => {
  const digit = jest.requireActual("@egovernments/digit-ui-components");
  return { ...digit, Button: jest.fn(digit.Button) };
});
const { Button } = require("@egovernments/digit-ui-components");
const addButtonSize = () => Button.mock.calls.at(-1)[0].size;

const SignInSpy = () => <p>signing in, then {useLocation().state?.from}</p>;

describe("SiteHeader", () => {
  it("links home and has one button, which signs the partner in to add a campaign", () => {
    render(
      <MemoryRouter>
        <SiteHeader />
        <Routes>
          <Route path="/sign-in" element={<SignInSpy />} />
          <Route path="*" element={null} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByRole("link", { name: "SHCC_HOME_LINK" })).toHaveAttribute("href", "/");
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "SHCC_ADD_CAMPAIGN" }));
    expect(screen.getByText("signing in, then /my/add")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("draws the button medium, and small on a phone, where its whole label would not fit", () => {
    const matchMedia = window.matchMedia;
    window.matchMedia = undefined;
    const { unmount } = render(
      <MemoryRouter>
        <SiteHeader />
      </MemoryRouter>
    );
    expect(addButtonSize()).toBe("medium");
    unmount();
    window.matchMedia = jest.fn(() => ({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() }));
    render(
      <MemoryRouter>
        <SiteHeader />
      </MemoryRouter>
    );
    expect(addButtonSize()).toBe("small");
    expect(window.matchMedia).toHaveBeenCalledWith("(max-width: 480px)");
    window.matchMedia = matchMedia;
  });
});
