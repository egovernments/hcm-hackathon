import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import type { Buildings } from "../../api/types";
import { makePlace } from "../../test/fixtures";
import { MapCard } from "./Buildings";

vi.mock("./PlanMap", () => ({ PlanMap: () => <div data-testid="map" />, Swatch: () => null }));

describe("MapCard", () => {
  beforeEach(() => {
    vi.spyOn(api, "outlines").mockResolvedValue([]);
    vi.spyOn(api, "buildings").mockResolvedValue({ is_on: false } as Buildings);
  });
  afterEach(() => vi.restoreAllMocks());

  it("says that nothing has a position, instead of a map of the world", async () => {
    render(<MapCard planId="mp_test" places={[makePlace()]} version={0} />);
    expect(await screen.findByText(/No village or site of this plan has a position yet/)).toBeInTheDocument();
    expect(screen.queryByTestId("map")).toBeNull();
  });

  it("draws the places that have a position", async () => {
    render(<MapCard planId="mp_test" places={[makePlace({ latitude: 9, longitude: 15 })]} version={0} />);
    expect(await screen.findByTestId("map")).toBeInTheDocument();
  });
});
