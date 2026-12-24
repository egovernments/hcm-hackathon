import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./api/client";
import { collectApi } from "./api/collect";
import type { MicroplanStatus } from "./api/types";
import { App } from "./App";
import { makeCollection, makeForm } from "./test/collectFixtures";
import { makePlan } from "./test/fixtures";

// Only the frame is tested here: which step opens, and which can be used.
vi.mock("./screens/Files", () => ({ Files: () => <p>files screen</p> }));
vi.mock("./screens/Columns", () => ({ Columns: () => <p>columns screen</p> }));
vi.mock("./screens/collect/FormStep", () => ({ FormStep: () => <p>form screen</p> }));
vi.mock("./screens/collect/AnswersStep", () => ({ AnswersStep: () => <p>answers screen</p> }));
vi.mock("./screens/plan/FirstPlan", () => ({ FirstPlan: () => <p>first plan screen</p> }));
vi.mock("./screens/decisions/Decisions", () => ({ Decisions: () => <p>decisions screen</p> }));
vi.mock("./screens/suggestions/Suggestions", () => ({ Suggestions: () => <p>suggestions screen</p> }));
vi.mock("./screens/final/FinalPlan", () => ({ FinalPlan: () => <p>final plan screen</p> }));

describe("the steps of a plan", () => {
  afterEach(() => {
    window.location.hash = "";
  });

  it.each<[MicroplanStatus, string, string[]]>([
    ["draft", "files screen", ["Files"]],
    ["mapping_review", "columns screen", ["Files", "Columns", "Places"]],
    [
      "issue_review",
      "first plan screen",
      ["Files", "Columns", "Places", "First plan", "Suggestions", "Decisions", "Final check"],
    ],
    [
      "final",
      "final plan screen",
      ["Files", "Columns", "Places", "First plan", "Suggestions", "Decisions", "Final check", "Final plan"],
    ],
  ])("%s", async (status, opens, usable) => {
    vi.spyOn(api, "microplan").mockResolvedValue(makePlan({ status }));
    window.location.hash = "/p/mp_test";
    render(<App />);
    expect(await screen.findByText(opens)).toBeInTheDocument();
    const steps = [...screen.getByRole("navigation", { name: "Progress" }).querySelectorAll("button")];
    expect(steps).toHaveLength(9);
    expect(steps.filter((b) => !b.disabled).map((b) => b.textContent)).toEqual(usable);
  });

  it.each([
    ["form screen", makeCollection({ form: null })],
    ["answers screen", makeCollection({ form: makeForm(), links_are_ready: false })],
  ])("a plan from the field opens where it needs somebody: %s", async (opens, collection) => {
    vi.spyOn(api, "microplan").mockResolvedValue(makePlan({ status: "draft", data_source: "collect" }));
    vi.spyOn(collectApi, "collection").mockResolvedValue(collection);
    window.location.hash = "/p/mp_test";
    render(<App />);
    expect(await screen.findByText(opens)).toBeInTheDocument();
    const steps = [...screen.getByRole("navigation", { name: "Progress" }).querySelectorAll("button")];
    expect(steps.filter((b) => !b.disabled).map((b) => b.textContent)).toEqual(["Form", "Answers"]);
  });

  it.each(["decisions", "suggestions"])("opens the step in the address: %s", async (step) => {
    vi.spyOn(api, "microplan").mockResolvedValue(makePlan());
    window.location.hash = `/p/mp_test/${step}`;
    render(<App />);
    expect(await screen.findByText(`${step} screen`)).toBeInTheDocument();
  });
});
