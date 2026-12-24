import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./api/client";
import type { MicroplanStatus } from "./api/types";
import { App } from "./App";
import { makePlan } from "./test/fixtures";

// Only the frame is tested here: which step opens, and which can be used.
vi.mock("./screens/Files", () => ({ Files: () => <p>files screen</p> }));
vi.mock("./screens/Columns", () => ({ Columns: () => <p>columns screen</p> }));
vi.mock("./screens/plan/FirstPlan", () => ({ FirstPlan: () => <p>first plan screen</p> }));
vi.mock("./screens/review/Review", () => ({ Review: () => <p>review screen</p> }));
vi.mock("./screens/finish/Finish", () => ({ Finish: () => <p>finish screen</p> }));

describe("the steps of a plan", () => {
  afterEach(() => {
    window.location.hash = "";
  });

  it.each<[MicroplanStatus, string, string[]]>([
    ["draft", "files screen", ["Files"]],
    ["mapping_review", "columns screen", ["Files"]],
    ["issue_review", "first plan screen", ["Files", "Plan", "Review", "Finish"]],
    ["final", "finish screen", ["Files", "Plan", "Review", "Finish"]],
  ])("%s", async (status, opens, usable) => {
    vi.spyOn(api, "microplan").mockResolvedValue(makePlan({ status }));
    window.location.hash = "/p/mp_test";
    render(<App />);
    expect(await screen.findByText(opens)).toBeInTheDocument();
    const steps = [...screen.getByRole("navigation", { name: "Progress" }).querySelectorAll("button")];
    expect(steps).toHaveLength(4);
    expect(steps.filter((b) => !b.disabled).map((b) => b.getAttribute("aria-label"))).toEqual(usable);
  });

  it("shows the pages of the first stage, and which of them can be used", async () => {
    vi.spyOn(api, "microplan").mockResolvedValue(makePlan({ status: "draft" }));
    window.location.hash = "/p/mp_test";
    render(<App />);
    const pages = await screen.findByRole("navigation", { name: "Pages of this stage" });
    const buttons = [...pages.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Files", "Columns", "Places"]);
    expect(buttons.map((b) => b.disabled)).toEqual([false, true, true]);
  });

  it.each([
    ["decisions", "review"],
    ["suggestions", "review"],
    ["check", "finish"],
    ["finish", "finish"],
  ])("opens the step in the address: %s", async (step, page) => {
    vi.spyOn(api, "microplan").mockResolvedValue(makePlan());
    window.location.hash = `/p/mp_test/${step}`;
    render(<App />);
    expect(await screen.findByText(`${page} screen`)).toBeInTheDocument();
  });
});
