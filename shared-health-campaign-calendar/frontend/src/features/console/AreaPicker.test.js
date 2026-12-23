import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import AreaPicker from "./AreaPicker";
import { emptyDraft } from "./addCampaign";
import { useAreaCountries } from "./useConsole";
import { calendarApi } from "../../services/calendarApi";

jest.mock("../../services/calendarApi", () => ({
  calendarApi: { listAreas: jest.fn() },
}));
jest.mock("./useConsole", () => ({
  ...jest.requireActual("./useConsole"),
  useAreaCountries: jest.fn(),
}));

const area = (key, path) => ({ key, name: path.split(" / ").pop(), path });
const X = area("x", "X");
const Y = area("y", "Y");
const NORTH = area("x/north", "X / North");
const SOUTH = area("x/south", "X / South");
const N1 = area("x/north/one", "X / North / One");
const TREE = { x: [NORTH, SOUTH], "x/north": [N1] };

let draft;
const Harness = ({ errors = {} }) => {
  const [d, setD] = useState(emptyDraft);
  draft = d;
  return (
    <AreaPicker
      draft={d}
      errors={errors}
      onChange={(patch) => setD((x) => ({ ...x, ...patch }))}
    />
  );
};
const open = (props) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <Harness {...props} />
    </QueryClientProvider>,
  );
const country = (index) =>
  fireEvent.change(screen.getByLabelText("SHCC_AC_COUNTRY"), {
    target: { value: String(index) },
  });

describe("AreaPicker", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAreaCountries.mockReturnValue({ data: [X, Y], isLoading: false });
    calendarApi.listAreas.mockImplementation((parent) =>
      Promise.resolve({ Areas: TREE[parent] || [] }),
    );
  });

  it("lists the boundaries under each level picked", async () => {
    open();
    country(0);
    expect(draft.country).toEqual({ key: "x", name: "X" });
    const level1 = await screen.findByRole("group", { name: "SHCC_AC_LEVEL" });
    expect(
      within(level1)
        .getAllByRole("checkbox")
        .map((c) => c.parentElement.textContent),
    ).toEqual(["North", "South"]);

    fireEvent.click(within(level1).getByRole("checkbox", { name: "North" }));
    expect(draft.picks).toEqual([[NORTH]]);
    expect(
      await screen.findByRole("checkbox", { name: "One" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "One" }));
    expect(draft.picks).toEqual([[NORTH], [N1]]);

    // Dropping North drops what was picked under it.
    fireEvent.click(screen.getByRole("checkbox", { name: "North" }));
    expect(draft.picks).toEqual([]);
    expect(screen.queryByRole("checkbox", { name: "One" })).toBeNull();
  });

  it("names the places picked, never their keys", async () => {
    const { container } = open();
    country(0);
    fireEvent.click(await screen.findByRole("checkbox", { name: "North" }));
    await screen.findByRole("checkbox", { name: "One" });
    expect(container).not.toHaveTextContent("x/north");
  });

  it("clears the boundaries when the country changes", async () => {
    open();
    country(0);
    fireEvent.click(await screen.findByRole("checkbox", { name: "South" }));
    expect(draft.picks).toEqual([[SOUTH]]);
    country(1);
    expect(draft).toMatchObject({
      country: { key: "y", name: "Y" },
      picks: [],
    });
  });

  it("shows the Level 1 error", async () => {
    open({ errors: { "level-0": ["SHCC_AC_ERR_FIRST_LEVEL"] } });
    country(0);
    await screen.findByRole("checkbox", { name: "North" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "SHCC_AC_ERR_FIRST_LEVEL",
    );
  });

  it("says when boundaries cannot be loaded", async () => {
    calendarApi.listAreas.mockRejectedValue(new Error("down"));
    open();
    country(0);
    expect(await screen.findByText("SHCC_AC_AREAS_FAILED")).toBeInTheDocument();
  });

  it("lets the country be typed without an area list", () => {
    useAreaCountries.mockReturnValue({ data: [], isLoading: false });
    open();
    expect(screen.getByText("SHCC_AC_NO_AREA_LIST")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^SHCC_AC_COUNTRY\b/), {
      target: { value: "Somewhere" },
    });
    expect(draft.country).toEqual({ key: "", name: "Somewhere" });
    expect(calendarApi.listAreas).not.toHaveBeenCalled();
  });

  it("shows a loader while the countries load", () => {
    useAreaCountries.mockReturnValue({ data: [], isLoading: true });
    open();
    expect(screen.getByRole("status")).toHaveTextContent(
      "SHCC_AC_LOADING_PLACES",
    );
  });
});
