import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { makeComparison, makeDashboard } from "../../test/fixtures";
import { ComparisonCard } from "./ComparisonCard";

it("shows what differs, and folds away what agrees", async () => {
  vi.spyOn(api, "allComparison").mockResolvedValue([
    makeComparison(),
    makeComparison({ boundary_code: "V2", location_name: "Dembe", plan_value: 600, value: 900, gap_percent: 50 }),
  ]);
  vi.spyOn(api, "withoutPastData").mockResolvedValue([]);
  render(<ComparisonCard planId="mp_test" dashboard={makeDashboard()} version={0} />);
  expect(await screen.findByText(/1 of 2 villages agree with the last campaign/)).toBeInTheDocument();
  expect(screen.getByText("Dembe")).toBeInTheDocument();
  expect(screen.queryByText("Kalgoa 1")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Show the other 1 village" }));
  expect(screen.getByText("Kalgoa 1")).toBeInTheDocument();
});
