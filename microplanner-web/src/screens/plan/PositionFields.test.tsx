import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import type { PlanMapProps } from "./PlanMap";
import { PlacesOnMap, PositionFields } from "./PositionFields";

vi.mock("./PlanMap", () => ({
  PlanMap: ({ pin, onPin }: PlanMapProps) => (
    <button onClick={() => onPin?.({ latitude: 9.123456, longitude: 15.5 })}>
      {pin ? `pin at ${pin.latitude}` : "no pin"}
    </button>
  ),
}));

function Form({ map }: { map: boolean }) {
  const [value, setValue] = useState({ lat: "", lon: "" });
  const fields = <PositionFields value={value} onChange={setValue} />;
  return map ? <PlacesOnMap.Provider value={{ places: [], outlines: [] }}>{fields}</PlacesOnMap.Provider> : fields;
}

it("takes a click on the map, and shows what is typed as a pin", async () => {
  render(<Form map />);
  expect(screen.queryByText("no pin")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Choose the place on the map" }));
  await userEvent.click(screen.getByRole("button", { name: "no pin" }));
  expect(screen.getByRole("textbox", { name: "Latitude" })).toHaveValue("9.123456");
  expect(screen.getByRole("textbox", { name: "Longitude" })).toHaveValue("15.5");

  await userEvent.clear(screen.getByRole("textbox", { name: "Latitude" }));
  await userEvent.type(screen.getByRole("textbox", { name: "Latitude" }), "8");
  expect(screen.getByRole("button", { name: "pin at 8" })).toBeInTheDocument();
});

it("offers only the numbers where no map is there", () => {
  render(<Form map={false} />);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByRole("textbox", { name: "Latitude" })).toBeInTheDocument();
});
