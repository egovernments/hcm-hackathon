import { act, render } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { previousPage, useRememberPreviousPage } from "./previousPage";

let go;
const Probe = () => {
  useRememberPreviousPage();
  go = useNavigate();
  return null;
};

afterEach(() => window.sessionStorage.clear());

describe("previous page", () => {
  it("remembers the page the visitor came from, not the one they are on", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Probe />
      </MemoryRouter>
    );
    expect(previousPage()).toBeNull();
    act(() => go("/country/chad"));
    expect(previousPage()).toBe("/");
    act(() => go("/all"));
    expect(previousPage()).toBe("/country/chad");
  });
});
