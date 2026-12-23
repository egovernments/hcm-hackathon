import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import SiteHeader from "./SiteHeader";

const show = (props) =>
  render(
    <MemoryRouter>
      <SiteHeader {...props} />
    </MemoryRouter>
  );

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
