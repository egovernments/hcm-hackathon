// Open flags in groups: the list on the Home page, and a group's own page. All data is made up.
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "../src/components/ui.jsx";
import { FlagGroups } from "../src/components/FlagGroups.jsx";
import GroupDetails from "../src/pages/employee/GroupDetails.jsx";
import { useGroups } from "../src/hooks/fieldwatch/index.js";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { ApiError } from "../src/services/errors.js";

vi.mock("../src/components/Shell.jsx", () => ({ useSession: () => ({ me: { userId: "sup" }, tz: "Asia/Kolkata" }) }));
vi.mock("../src/services/fieldwatch/FieldWatchService.js", () => ({ FieldWatchService: { me: vi.fn(async () => ({ userId: "sup" })), groups: vi.fn(), group: vi.fn(), decideGroup: vi.fn(), flagsInFull: vi.fn() } }));
let aiOn = false;
const askAi = vi.fn();
vi.mock("../src/services/ai.js", () => ({
  aiAnswers: (status) => status?.enabled === true,
  aiStatusQuery: { queryKey: ["ai-status"], queryFn: async () => ({ enabled: aiOn }), staleTime: Infinity, retry: false },
  askAi: (...args) => askAi(...args),
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); aiOn = false; });

const flags = Array.from({ length: 21 }, (_, i) => ({
  id: i + 1, rowVersion: 3, ruleId: "R-T", title: "Made-up rule", workerRef: `W-${i + 1}`, measured: 50 - i, threshold: 24, status: "NEW", canAct: true,
}));
const BIG = {
  id: 7, tenantId: "aa", kind: "AREA", lane: "QUICK_CHECK", ruleIds: ["R-T"], title: "Made-up rule", severity: "medium", status: "NEW", areaPath: "d/a1/",
  day: "2026-01-15", openFlags: 21, workers: 21, measuredMin: 30, measuredMax: 50, threshold: 24, canAct: true, allowedActions: ["START_REVIEW", "DISMISS"],
  sampleFrom: 20, innocentReason: "Made-up innocent reason.",
};
const OTHER = { ...BIG, id: 8, kind: "WORKER", workerRef: "W-90", title: "Second made-up rule", openFlags: 2, workers: 1 };
const SINGLE = { ...BIG, id: undefined, flagId: 99, kind: "SINGLE", lane: "DO_NOW", workerRef: "W-99", openFlags: 1, workers: 1, title: "Lone flag" };
const LIST = {
  TotalCount: 3, Cases: [SINGLE, BIG, OTHER],
  Lanes: [{ lane: "DO_NOW", cases: 1, flags: 1 }, { lane: "QUICK_CHECK", cases: 2, flags: 23 }, { lane: "CAN_WAIT", cases: 0, flags: 0 }],
};
const detail = (id) => (id === 7 ? { ...BIG, flags, sample: [1, 6, 11, 16, 21] } : { ...OTHER, flags: flags.slice(0, 2), sample: [1, 2] });

function List() {
  const [offset, setOffset] = useState(0);
  return <FlagGroups query={useGroups("", true)} now={null} tz="Asia/Kolkata" empty="open" offset={offset} onPage={setOffset} />;
}
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const show = (at = "/", qc = client()) => render(
  <QueryClientProvider client={qc}>
    <MemoryRouter initialEntries={[at]}><ToastProvider>
      <Routes>
        <Route index element={<List />} />
        <Route path="groups/:id" element={<GroupDetails />} />
        <Route path="flags/:id" element={<p>Flag page</p>} />
      </Routes>
    </ToastProvider></MemoryRouter>
  </QueryClientProvider>,
);
const line = (name) => screen.findByRole("link", { name });

beforeEach(() => {
  S.groups.mockResolvedValue(LIST);
  S.group.mockImplementation(async (id) => detail(id));
});

test("a group's line opens its page, with the sample first, and a lone flag links to its own page", async () => {
  show();
  expect((await line(/Lone flag/)).getAttribute("href")).toBe("/flags/99");
  expect(screen.queryByText("Can wait")).toBeNull();
  expect(within(await line(/Lone flag/)).queryByText("Group")).toBeNull(); // only real groups are marked
  expect(within(await line(/Lone flag/)).getByText("Start review")).toBeTruthy();
  expect(within(await line(/^Group Made-up rule/)).getByText("Start review (21)")).toBeTruthy();
  fireEvent.click(await line(/^Group Made-up rule/));
  expect(await screen.findByRole("heading", { level: 1, name: "Made-up rule" })).toBeTruthy();
  expect(screen.getByText("Look at these 5 of 21 first")).toBeTruthy();
  expect(screen.getAllByRole("checkbox").length).toBe(5);
  fireEvent.click(screen.getByRole("button", { name: "Show all 21 flags" }));
  expect(screen.getAllByRole("checkbox").length).toBe(21);
  fireEvent.click(await screen.findByRole("link", { name: "Next group" }));
  expect(await screen.findByRole("heading", { level: 1, name: "Second made-up rule" })).toBeTruthy();
  expect(screen.getByText("All 2 flags")).toBeTruthy();
});

test("a large dismissal needs a reason and the sample, not a note; an unticked flag is taken out; then the page says the group is finished", async () => {
  S.decideGroup.mockImplementation(async () => {
    S.group.mockResolvedValue({ ...BIG, status: "FINISHED", openFlags: 0, canAct: false, allowedActions: [], sample: [], flags: flags.slice(1).map((f) => ({ ...f, status: "DISMISSED", canAct: false })) });
    return { Decided: flags.slice(1).map((f) => f.id), Skipped: [], TakenOut: [1], Case: null };
  });
  show("/groups/7"); // as when coming back from a flag's page
  fireEvent.click((await screen.findAllByRole("checkbox"))[0]);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss (20)" }));
  const dialog = within(screen.getByRole("dialog"));
  const save = dialog.getByRole("button", { name: "Dismiss 20 flags" });
  fireEvent.click(save);
  expect(dialog.getByText("Reason is required.")).toBeTruthy();
  expect(dialog.queryByText("Note is required.")).toBeNull();
  expect(dialog.getByText(/Look at the sample flags first/)).toBeTruthy();
  expect(S.decideGroup).not.toHaveBeenCalled();

  fireEvent.click(dialog.getByLabelText("Recorded later in bulk"));
  fireEvent.change(dialog.getByRole("textbox"), { target: { value: " Typed in later " } });
  fireEvent.click(dialog.getByLabelText(/I looked at the 5 sample flags/));
  fireEvent.click(save);
  await waitFor(() => expect(S.decideGroup).toHaveBeenCalled());
  const sent = S.decideGroup.mock.calls[0][0];
  expect(sent.flags.map((f) => f.id)).toEqual(flags.slice(1).map((f) => f.id));
  expect(sent).toMatchObject({ takeOut: [1], sampleChecked: true, workflow: { action: "DISMISS", reasonCode: "BULK_ENTRY", comments: "Typed in later" } });
  expect(await screen.findByText("Dismissed 20 flags. 1 flag taken out and still open.")).toBeTruthy();
  await waitFor(() => expect(document.activeElement.textContent).toBe("This group is finished"));
  expect(screen.getByRole("link", { name: "Next group" }).getAttribute("href")).toBe("/groups/8");
});

test("flags that were left as before are named, with the reason", async () => {
  S.decideGroup.mockResolvedValue({ Decided: [2], Skipped: [{ id: 1, reason: "CHANGED" }], TakenOut: [], Case: { ...OTHER, openFlags: 2 } });
  show("/groups/8");
  fireEvent.click(await screen.findByRole("button", { name: "Start review (2)" }));
  expect(await screen.findByText(/#1: changed while you were looking/)).toBeTruthy();
});

test("each step counts and sends only the flags that are at it", async () => {
  S.group.mockResolvedValue({ ...OTHER, allowedActions: ["START_REVIEW", "CONFIRM", "DISMISS"], flags: [flags[0], { ...flags[1], status: "IN_REVIEW" }], sample: [1, 2] });
  S.decideGroup.mockResolvedValue({ Decided: [1], Skipped: [], TakenOut: [], Case: null });
  show("/groups/8");
  const start = await screen.findByRole("button", { name: "Start review (1)" });
  expect(screen.getByRole("button", { name: "Validate (1)" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Dismiss (2)" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Validate (1)" }));
  expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Validate 1 flag" })).toBeTruthy();
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
  fireEvent.click(start);
  await waitFor(() => expect(S.decideGroup.mock.calls[0]?.[0].flags.map((f) => f.id)).toEqual([1]));

  // With the new flag unticked, there is nothing left to start.
  fireEvent.click((await screen.findAllByRole("checkbox"))[0]);
  expect((await screen.findByRole("button", { name: "Start review (0)" })).disabled).toBe(true);
});

test("a group is validated without a finding, unless that would replace one that is already written", async () => {
  const review = flags.slice(0, 2).map((f) => ({ ...f, status: "IN_REVIEW" }));
  S.group.mockResolvedValue({ ...OTHER, status: "IN_REVIEW", allowedActions: ["CONFIRM", "DISMISS"], flags: review, sample: [1, 2] });
  S.decideGroup.mockResolvedValue({ Decided: [1, 2], Skipped: [], TakenOut: [], Case: null });
  S.flagsInFull.mockResolvedValueOnce([{ id: 1, context: { finding: "Early start" } }, { id: 2, context: {} }]).mockResolvedValue([{ id: 1, context: {} }, { id: 2 }]);
  show("/groups/8");
  fireEvent.click(await screen.findByRole("button", { name: "Validate (2)" }));
  const save = () => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Validate 2 flags" }));
  save();
  expect(await screen.findByText(/^“What you found” is already written on 1 flag of these/)).toBeTruthy();
  expect(S.decideGroup).not.toHaveBeenCalled();
  save();
  await waitFor(() => expect(S.decideGroup.mock.calls[0]?.[0]).toMatchObject({ workflow: { action: "CONFIRM" }, context: { finding: "No details added." } }));
});

test("a group of several workers names the worker of each flag; a group of one worker does not", async () => {
  S.group.mockImplementation(async (id) => { const g = detail(id); return { ...g, flags: g.flags.map((f, i) => (i ? f : { ...f, workerName: "tester_one" })) }; });
  show("/groups/7");
  expect((await screen.findByText("Worker tester_one")).title).toBe("W-1");
  expect(screen.getByText("Worker W-6")).toBeTruthy(); // no name: the code
  cleanup();
  show("/groups/8");
  await screen.findByText("All 2 flags");
  expect(screen.queryByText("Worker tester_one")).toBeNull();
});

test("the note of a group is optional, and Claude's warning about it can be overruled", async () => {
  aiOn = true;
  askAi.mockResolvedValue({ comments: [{ field: "note", verdict: "too_vague", reason: "Say what showed these were GPS errors." }] });
  S.group.mockImplementation(async () => ({ ...detail(8), flags: detail(8).flags.map((f) => ({ ...f, workerRef: "W-SECRET", workerName: "secret_name" })), workerRef: "W-SECRET", workerName: "secret_name", areaPath: "secret/area/" }));
  S.decideGroup.mockResolvedValue({ Decided: [1, 2], Skipped: [], TakenOut: [], Case: null });
  show("/groups/8");
  fireEvent.click(await screen.findByRole("button", { name: "Dismiss (2)" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(await dialog.findByText(/Claude checks that each comment fits these flags/)).toBeTruthy();
  fireEvent.click(dialog.getByLabelText("GPS error"));
  fireEvent.change(dialog.getByRole("textbox"), { target: { value: "ok" } });
  fireEvent.click(dialog.getByRole("button", { name: "Dismiss 2 flags" }));
  expect(await dialog.findByText("Too vague.")).toBeTruthy();
  expect(S.decideGroup).not.toHaveBeenCalled();
  const [feature, body] = askAi.mock.calls[0];
  expect([feature, body.action, body.comments]).toEqual(["comment", "DISMISS", [{ field: "note", text: "ok" }]]);
  expect(body.flag.explanation).toContain("saved on 2 flags of one worker");
  expect(JSON.stringify(body)).not.toMatch(/secret/i); // no worker, no area

  fireEvent.click(dialog.getByRole("button", { name: "Dismiss 2 flags anyway" }));
  await waitFor(() => expect(S.decideGroup.mock.calls[0]?.[0].workflow).toEqual({ action: "DISMISS", reasonCode: "GPS_ERROR", comments: "ok" }));
  expect(askAi).toHaveBeenCalledTimes(1);
});

test("a group dismissed without a note is saved at once, with nothing sent to Claude", async () => {
  aiOn = true;
  S.decideGroup.mockResolvedValue({ Decided: [1, 2], Skipped: [], TakenOut: [], Case: null });
  show("/groups/8");
  fireEvent.click(await screen.findByRole("button", { name: "Dismiss (2)" }));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.click(dialog.getByLabelText("GPS error"));
  fireEvent.click(dialog.getByRole("button", { name: "Dismiss 2 flags" }));
  await waitFor(() => expect(S.decideGroup.mock.calls[0]?.[0].workflow).toMatchObject({ action: "DISMISS", reasonCode: "GPS_ERROR" }));
  expect(S.decideGroup.mock.calls[0][0].workflow.comments).toBeUndefined();
  expect(askAi).not.toHaveBeenCalled();
});

test("a failed save keeps what was typed", async () => {
  S.decideGroup.mockRejectedValue(new ApiError(0, { code: "NETWORK", message: "Cannot reach the engine." }));
  show("/groups/8");
  fireEvent.click(await screen.findByRole("button", { name: "Dismiss (2)" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.queryByRole("checkbox")).toBeNull(); // a small group needs no sample
  fireEvent.click(dialog.getByLabelText("GPS error"));
  fireEvent.change(dialog.getByRole("textbox"), { target: { value: "Poor signal" } });
  fireEvent.click(dialog.getByRole("button", { name: "Dismiss 2 flags" }));
  expect(await dialog.findByText("Cannot reach the engine.")).toBeTruthy();
  expect(dialog.getByRole("textbox").value).toBe("Poor signal");
});

test("20 lines a page", async () => {
  const many = Array.from({ length: 25 }, (_, i) => ({ ...OTHER, id: i + 1, title: `Group ${i + 1}.` }));
  S.groups.mockResolvedValue({ TotalCount: 25, Cases: many, Lanes: [{ lane: "QUICK_CHECK", cases: 25, flags: 50 }] });
  show();
  expect(await screen.findByText("1–20 of 25")).toBeTruthy();
  expect(screen.queryByText("Group 21.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  expect(screen.getByText("21–25 of 25")).toBeTruthy();
  expect(screen.getByText("Group 21.")).toBeTruthy();
});

test("a group that is not there says so", async () => {
  S.group.mockResolvedValue(null);
  show("/groups/404");
  expect(await screen.findByText("Nothing to show")).toBeTruthy();
});

test("only the box ticks, the row links to the flag, and an unticked flag stays unticked after a look at its page", async () => {
  const qc = client();
  show("/groups/8", qc);
  const [box] = await screen.findAllByRole("checkbox");
  fireEvent.click(within(box.closest("li")).getByText("Made-up rule"));
  expect(box.checked).toBe(true);
  expect(screen.getByRole("link", { name: "Open flag #1" }).getAttribute("href")).toBe("/flags/1");
  expect(screen.queryByText("W-1")).toBeNull(); // the row names the flag, not the worker
  fireEvent.click(box);
  cleanup(); // the user opens the flag, then comes back
  show("/groups/8", qc);
  expect((await screen.findAllByRole("checkbox")).map((b) => b.checked)).toEqual([false, true]);
  expect(screen.getByText("1 flag will be taken out")).toBeTruthy();
});

test("a flag not escalated to the user has no box, and the page says why", async () => {
  S.group.mockResolvedValue({ ...OTHER, flags: [{ ...flags[0], canAct: false }, flags[1]], sample: [1, 2] });
  show("/groups/8");
  expect(await screen.findByText("Read only")).toBeTruthy();
  expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  expect(screen.getByText(/1 flag marked Read only was reported and can no longer change/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Start review (1)" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open flag #1" })).toBeTruthy();
});
