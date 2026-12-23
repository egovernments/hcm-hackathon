// The cards above the flag list are the only place to choose a status.
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "../src/components/ui.jsx";
import App from "../src/App.jsx";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";

afterEach(cleanup);
// jsdom has neither.
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
window.scrollTo = () => {};

test("each card's count is the list it opens, and one card is always on", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}><MemoryRouter><ToastProvider><App /></ToastProvider></MemoryRouter></QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /Aisha Bello/ }, { timeout: 5_000 })); // the first load of the mock is slow on a busy machine
  const cards = within(await screen.findByRole("group", { name: "Show flags by status" }));
  await waitFor(() => expect(cards.queryAllByText("–")).toEqual([]));
  const buttons = cards.getAllByRole("button");
  expect(buttons.map((b) => b.querySelector(".label").textContent)).toEqual(["All flags", "Open", "High severity", "Escalated", "Closed", "Dismissed"]);
  expect(buttons[1].getAttribute("aria-pressed")).toBe("true"); // the page opens on Open
  for (const button of buttons) {
    fireEvent.click(button);
    expect(buttons.filter((b) => b.getAttribute("aria-pressed") === "true")).toEqual([button]);
    const count = Number(button.querySelector("b").textContent);
    await waitFor(() => expect(document.querySelector(".fw-queue-bar").textContent).toMatch(new RegExp(`^${count} flag`)));
  }
  expect(within(screen.getByRole("group", { name: "Filter flags" })).queryByText("Status")).toBeNull();

  // Clear empties the filter bar and leaves the chosen status alone.
  fireEvent.change(screen.getByLabelText("Severity"), { target: { value: "low" } });
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(buttons[5].getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByLabelText("Severity").value).toBe("");
}, 15_000);

test("the search box finds flags by number, words and status, and says when nothing fits", async () => {
  sessionStorage.setItem("fw_mock_session", "sup-aisha");
  render(
    <QueryClientProvider client={new QueryClient()}><MemoryRouter><ToastProvider><App /></ToastProvider></MemoryRouter></QueryClientProvider>,
  );
  const box = await screen.findByLabelText("Search");
  const rows = () => [...document.querySelectorAll(".fw-queue tbody tr")];
  await waitFor(() => expect(rows().length).toBeGreaterThan(1));
  const type = (value) => fireEvent.change(box, { target: { value } });

  const before = rows().length;
  type(" zz "); // two letters: no search yet, and it says so
  expect(screen.getByText("Type at least 3 characters")).toBeTruthy();
  expect(rows().length).toBe(before);
  type("#1003");
  expect(screen.queryByText("Type at least 3 characters")).toBeNull();
  await waitFor(() => expect(rows().map((r) => r.querySelector("b").textContent)).toEqual(["#1003"]));
  expect(screen.getByRole("button", { name: "Grouped" }).disabled).toBe(true); // a search shows single flags
  type("VISITS high");
  await waitFor(() => expect(rows().length).toBeGreaterThan(0));
  await waitFor(() => rows().forEach((r) => expect(r.textContent).toMatch(/visits[^]*high/i)));
  type("no such flag");
  expect(await screen.findByText("No flags match your search")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(box.value).toBe("");
  await waitFor(() => expect(rows().length).toBeGreaterThan(1));
});

test("the list opens on all flags; the groups come second and stay chosen after a look at a flag", async () => {
  sessionStorage.clear();
  const show = () => render(
    <QueryClientProvider client={new QueryClient()}><MemoryRouter><ToastProvider><App /></ToastProvider></MemoryRouter></QueryClientProvider>,
  );
  const views = async () => within(await screen.findByRole("group", { name: "Show flags as" })).getAllByRole("button");
  const chosen = async () => (await views()).map((b) => [b.textContent, b.getAttribute("aria-pressed")]);
  show();
  fireEvent.click(await screen.findByRole("button", { name: /Aisha Bello/ }));
  expect(await chosen()).toEqual([["All flags", "true"], ["Suggested", "false"], ["Grouped", "false"]]);
  expect((await views())[1].disabled).toBe(true); // the mock has no AI order
  fireEvent.click((await views())[2]);
  expect(await screen.findByText("Quick check")).toBeTruthy();
  cleanup();
  show();
  expect(await chosen()).toEqual([["All flags", "false"], ["Suggested", "false"], ["Grouped", "true"]]);
  fireEvent.click((await views())[0]);
  expect(screen.queryByText("Quick check")).toBeNull();
});

test("the suggested order is asked for once chosen, on every card, and stays chosen", async () => {
  sessionStorage.setItem("fw_mock_session", "sup-aisha");
  const flags = S.flags;
  const asked = vi.spyOn(S, "flags").mockImplementation(async (...args) => ({ ...(await flags(...args)), suggestedOrder: true }));
  render(
    <QueryClientProvider client={new QueryClient()}><MemoryRouter><ToastProvider><App /></ToastProvider></MemoryRouter></QueryClientProvider>,
  );
  const button = async () => within(await screen.findByRole("group", { name: "Show flags as" })).getByRole("button", { name: "Suggested" });
  await waitFor(async () => expect((await button()).disabled).toBe(false));
  expect(asked.mock.calls.some(([f]) => f.sortBy)).toBe(false); // most urgent first until then
  fireEvent.click(await button());
  await screen.findByText(/in the suggested order/);
  expect(asked.mock.lastCall[0].sortBy).toBe("SUGGESTED");
  fireEvent.click(within(screen.getByRole("group", { name: "Show flags by status" })).getByRole("button", { name: /Dismissed/ }));
  await waitFor(() => expect(asked.mock.lastCall[0]).toMatchObject({ status: ["DISMISSED"], sortBy: "SUGGESTED" }));
  expect((await button()).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("button", { name: "Grouped" }).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "All flags" }));
  asked.mockRestore();
});

test("a flag opened from a group shows the way back: flag, group, flags", async () => {
  sessionStorage.setItem("fw_mock_session", "sup-aisha");
  render(
    <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/groups/1"]}><ToastProvider><App /></ToastProvider></MemoryRouter></QueryClientProvider>,
  );
  const path = () => screen.getByRole("navigation", { name: "Breadcrumb" }).textContent;
  const [flag] = await screen.findAllByRole("link", { name: /^Open flag/ });
  expect(path()).toBe("BackFlags/Group 1");
  fireEvent.click(flag);
  fireEvent.click(await screen.findByRole("link", { name: "Back to group 1" }));
  expect(await screen.findByText("Why these are together")).toBeTruthy();
  fireEvent.click(screen.getByRole("link", { name: "Back to flags" }));
  expect((await screen.findByRole("button", { name: "Grouped" })).getAttribute("aria-pressed")).toBe("true");
});
