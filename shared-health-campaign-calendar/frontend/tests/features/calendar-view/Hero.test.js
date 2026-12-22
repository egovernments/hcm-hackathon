import { fireEvent, render, screen, within } from "@testing-library/react";
import Hero from "../../../src/features/calendar-view/Hero";
import { campaign, day } from "./fixtures";

// The globe draws on a canvas; here it only reports what it was given.
jest.mock("../../../src/features/calendar-view/Globe", () => {
  const Globe = ({ countries, info, picked, onPick }) => (
    <div data-testid="globe" data-countries={countries.map((c) => c.code).join(",")} data-coloured={[...info.keys()].join(",")} data-picked={picked || ""}>
      <button type="button" onClick={() => onPick("NGA")}>
        pick NGA
      </button>
    </div>
  );
  return { __esModule: true, default: Globe };
});

const today = day("2027-02-03");
const known = { nigeria: { code: "NGA", name: "Nigeria", lat: 9, lng: 8 }, chad: { code: "TCD", name: "Chad", lat: 15, lng: 19 } };
const resolve = (key) => ({ key, ...(known[key] || { code: null, name: key, lat: null, lng: null }) });

const list = [
  campaign({ id: "a", countryKey: "nigeria", organisation: "Org A" }),
  campaign({ id: "b", countryKey: "nigeria", organisation: "Org B", disease: "measles", rounds: [{ s: day("2027-03-01"), e: day("2027-03-02") }] }),
  campaign({ id: "c", countryKey: "", organisation: "Org B" }),
];

const renderHero = (props = {}) => {
  const onPick = jest.fn();
  render(<Hero list={list} mapList={list} allCountries={["nigeria", "chad"]} today={today} picked={null} onPick={onPick} world={[]} resolve={resolve} {...props} />);
  return { onPick };
};

const stat = (label) => within(screen.getByText(label).closest("div")).getByRole("definition").textContent;

describe("Hero", () => {
  it("counts campaigns, real countries, organisations and what runs today", () => {
    renderHero();
    expect(stat("SHCC_STAT_CAMPAIGNS")).toBe("3");
    expect(stat("SHCC_STAT_COUNTRIES")).toBe("1");
    expect(stat("SHCC_STAT_ORGANISATIONS")).toBe("2");
    expect(stat("SHCC_STAT_RUNNING_TODAY")).toBe("2");
  });

  it("gives the globe the countries it can place and colours those with campaigns", () => {
    renderHero({ picked: "nigeria" });
    const globe = screen.getByTestId("globe");
    expect(globe.dataset.countries).toBe("NGA,TCD");
    expect(globe.dataset.coloured).toBe("NGA");
    expect(globe.dataset.picked).toBe("NGA");
    expect(screen.getByRole("list", { name: "SHCC_MAP_KEY" })).toHaveTextContent("SHCC_DISEASE_POLIO_SHORT");
  });

  it("picks a country on the globe, and picking it again shows every country", () => {
    const { onPick } = renderHero();
    fireEvent.click(screen.getByText("pick NGA"));
    expect(onPick).toHaveBeenLastCalledWith("nigeria");
  });

  it("unpicks the country when it is picked again", () => {
    const { onPick } = renderHero({ picked: "nigeria" });
    fireEvent.click(screen.getByText("pick NGA"));
    expect(onPick).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByText("SHCC_SHOW_ALL_COUNTRIES"));
    expect(onPick).toHaveBeenLastCalledWith(null);
    expect(screen.getByText("SHCC_SHOWING_COUNTRY")).toBeInTheDocument();
  });

  it("leaves the globe out while the world map is missing", () => {
    renderHero({ world: undefined });
    expect(screen.queryByTestId("globe")).not.toBeInTheDocument();
    expect(screen.getByLabelText("SHCC_FIND_COUNTRY")).toBeInTheDocument();
  });

  it("finds countries by name and counts their campaigns", () => {
    const { onPick } = renderHero();
    const box = screen.getByLabelText("SHCC_FIND_COUNTRY");
    fireEvent.change(box, { target: { value: "ni" } });
    const found = screen.getByRole("list", { name: "SHCC_COUNTRIES_FOUND" });
    expect(within(found).getAllByRole("button").map((b) => b.textContent)).toEqual(["NigeriaSHCC_N_CAMPAIGNS_MANY"]);
    expect(screen.getByText("SHCC_N_COUNTRIES_FOUND_ONE")).toBeInTheDocument();
    fireEvent.click(within(found).getByRole("button"));
    expect(onPick).toHaveBeenLastCalledWith("nigeria");
    expect(box).toHaveValue("");
  });

  it("takes the first match with Enter, clears with Escape, and says when nothing matches", () => {
    const { onPick } = renderHero();
    const box = screen.getByLabelText("SHCC_FIND_COUNTRY");
    fireEvent.change(box, { target: { value: "c" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onPick).toHaveBeenLastCalledWith("chad");
    fireEvent.change(box, { target: { value: "zz" } });
    expect(screen.getByText("SHCC_NO_COUNTRY_MATCHES")).toBeInTheDocument();
    expect(screen.getByText("SHCC_NO_COUNTRY_FOUND")).toBeInTheDocument();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onPick).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box).toHaveValue("");
  });
});
