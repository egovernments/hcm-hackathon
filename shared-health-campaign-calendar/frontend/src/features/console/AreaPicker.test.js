import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import AreaPicker from "./AreaPicker";
import { useAreaCountries } from "./useConsole";
import { calendarApi } from "../../services/calendarApi";

jest.mock("../../services/calendarApi", () => ({ calendarApi: { searchAreas: jest.fn() } }));
jest.mock("./useConsole", () => ({
  ...jest.requireActual("./useConsole"),
  useAreaCountries: jest.fn(),
}));

const Harness = ({ start = "", errors = {} }) => {
  const [country, setCountry] = useState(start);
  const [areas, setAreas] = useState([]);
  return (
    <>
      <AreaPicker country={country} areas={areas} onCountry={setCountry} onAreas={setAreas} errors={errors} />
      <output data-testid="areas">{areas.join("|")}</output>
    </>
  );
};

const NIGERIA = { key: "ng", name: "Nigeria", path: "Nigeria" };
const JOS = { key: "jos", name: "Jos North", level: 3, levelName: "LGA", path: "Nigeria / Plateau / Jos North" };

const search = async (text) => {
  fireEvent.change(screen.getByLabelText("SHCC_CS_PLACES_IN"), { target: { value: text } });
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
};

describe("AreaPicker with the calendar's area list", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    useAreaCountries.mockReturnValue({ data: [NIGERIA], isLoading: false });
  });
  afterEach(() => jest.useRealTimers());

  it("picks a country, then finds and adds places by name", async () => {
    calendarApi.searchAreas.mockResolvedValue({ Areas: [NIGERIA, JOS, { key: "x", name: "No path" }] });
    render(<Harness />);
    expect(screen.queryByLabelText("SHCC_CS_PLACES_IN")).toBeNull();
    // The country is a DIGIT Dropdown (a <select> of option indexes in the test stub).
    fireEvent.change(screen.getByLabelText("SHCC_CS_FIELD_COUNTRY"), { target: { value: "0" } });
    expect(screen.getByText("SHCC_CS_WHOLE_COUNTRY")).toBeInTheDocument();

    await search("j");
    expect(calendarApi.searchAreas).not.toHaveBeenCalled();
    await search("jos");
    expect(calendarApi.searchAreas).toHaveBeenCalledWith("Nigeria", "jos");
    const add = screen.getByRole("button", { name: /Jos North/ });
    expect(screen.getByText("LGA · Nigeria / Plateau / Jos North")).toBeInTheDocument();
    fireEvent.click(add);
    expect(screen.getByTestId("areas")).toHaveTextContent("Nigeria / Plateau / Jos North");
    expect(add).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "SHCC_CS_REMOVE_PLACE" }));
    expect(screen.getByTestId("areas")).toHaveTextContent("");
  });

  it("says when nothing matches, or the search failed", async () => {
    calendarApi.searchAreas.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("down"));
    render(<Harness start="Nigeria" />);
    await search("zz");
    expect(screen.getByText("SHCC_CS_PLACES_NONE")).toBeInTheDocument();
    await search("zzz");
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_PLACES_FAILED");
  });

  it("shows that it is searching", async () => {
    calendarApi.searchAreas.mockReturnValue(new Promise(() => {}));
    render(<Harness start="Nigeria" />);
    await search("jos");
    expect(screen.getAllByRole("status").some((s) => s.textContent === "SHCC_CS_SEARCHING...")).toBe(true);
  });

  it("shows a country error", () => {
    render(<Harness errors={{ country: "SHCC_CS_ERR_COUNTRY" }} />);
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_ERR_COUNTRY");
  });
});

describe("AreaPicker without an area list", () => {
  beforeEach(() => useAreaCountries.mockReturnValue({ data: undefined, isLoading: false }));

  it("takes a typed country and typed places", () => {
    render(<Harness />);
    expect(screen.getByText("SHCC_CS_NO_AREA_LIST")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("SHCC_CS_FIELD_COUNTRY"), { target: { value: "Chad " } });
    const place = screen.getByLabelText("SHCC_CS_PLACES_IN");
    const addPlace = screen.getByRole("button", { name: "SHCC_CS_ADD_PLACE" });
    fireEvent.click(addPlace);
    expect(screen.getByTestId("areas")).toHaveTextContent("");
    fireEvent.change(place, { target: { value: "Logone" } });
    fireEvent.click(addPlace);
    fireEvent.change(place, { target: { value: "chad / Mayo-Kebbi" } });
    fireEvent.click(addPlace);
    fireEvent.change(place, { target: { value: "Logone" } });
    fireEvent.click(addPlace);
    expect(screen.getByTestId("areas")).toHaveTextContent("Chad / Logone|chad / Mayo-Kebbi");
    expect(place).toHaveValue("");
  });

  it("marks a typed country that is missing", () => {
    render(<Harness errors={{ country: "SHCC_CS_ERR_COUNTRY" }} />);
    expect(screen.getByRole("alert")).toHaveTextContent("SHCC_CS_ERR_COUNTRY");
    expect(screen.getByLabelText("SHCC_CS_FIELD_COUNTRY")).toHaveAttribute("aria-invalid", "true");
  });

  it("does not say there is no list while still loading", () => {
    useAreaCountries.mockReturnValue({ data: [], isLoading: true });
    render(<Harness />);
    expect(screen.queryByText("SHCC_CS_NO_AREA_LIST")).toBeNull();
  });
});
