import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import SiteHeader from "./SiteHeader";

const show = (props) =>
  render(
    <MemoryRouter>
      <SiteHeader {...props} />
    </MemoryRouter>
  );

afterEach(() => {
  delete window.globalConfigs;
});

describe("SiteHeader", () => {
  it("links home, goes to sign-in, and opens HCM Console in a new tab to add a campaign", () => {
    window.globalConfigs = { getConfig: (k) => (k === "HCM_CONSOLE_URL" ? "https://console.example.org" : undefined) };
    const open = jest.spyOn(window, "open").mockImplementation(() => null);
    render(
      <MemoryRouter>
        <SiteHeader />
        <Routes>
          <Route path="/sign-in" element={<p>signing in</p>} />
          <Route path="*" element={null} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByRole("link", { name: "SHCC_HOME_LINK" })).toHaveAttribute("href", "/");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_ADD_CAMPAIGN SHCC_OPENS_HCM_CONSOLE" }));
    expect(open).toHaveBeenCalledWith("https://console.example.org", "_blank", "noopener,noreferrer");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_SIGN_IN" }));
    expect(screen.getByText("signing in")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    open.mockRestore();
  });

  it("hides the add button when no console address is set", () => {
    window.globalConfigs = { getConfig: () => "" };
    show();
    expect(screen.queryByRole("button", { name: /SHCC_ADD_CAMPAIGN/ })).not.toBeInTheDocument();
  });

  it("switches country on calendar pages", () => {
    const onPick = jest.fn();
    const options = [
      { key: "chad", name: "Chad" },
      { key: "nigeria", name: "Nigeria" },
    ];
    show({ countryPicker: { options, selected: options[1], onPick } });
    const box = screen.getByRole("combobox", { name: "SHCC_CHANGE_COUNTRY" });
    expect(box).toHaveValue("1");
    fireEvent.change(box, { target: { value: "0" } });
    expect(onPick).toHaveBeenCalledWith("chad");
  });
});
