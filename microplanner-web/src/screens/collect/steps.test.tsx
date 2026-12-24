import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { collectApi } from "../../api/collect";
import type { Candidate, Collection } from "../../api/collectTypes";
import { LAYOUT, makeAnswer, makeArea, makeCollection, makeForm, OFFERED } from "../../test/collectFixtures";
import { makePlan, makeRate, makeSummary } from "../../test/fixtures";
import { AnswersStep } from "./AnswersStep";
import { FormStep } from "./FormStep";

vi.mock("./AreasMap", () => ({ AreasMap: () => <p>map</p> }));

const PLAN = makePlan({ status: "draft", data_source: "collect" });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const row = (name: string) => within(screen.getByRole("row", { name: new RegExp(name) }));
const load = (collection: Collection) => vi.spyOn(collectApi, "collection").mockResolvedValue(collection);

beforeEach(() => {
  vi.spyOn(collectApi, "formTemplates").mockResolvedValue(OFFERED);
  vi.spyOn(collectApi, "facts").mockResolvedValue([{ boundary_code: "TST_HA_A", villages: 3, last_people: 1000 }]);
  vi.spyOn(collectApi, "map").mockResolvedValue({ type: "FeatureCollection", features: [] });
  vi.spyOn(collectApi, "candidates").mockResolvedValue([]);
});
afterEach(() => {
  vi.restoreAllMocks();
  window.location.hash = "";
});

describe("the form", () => {
  it("starts from a template, gets an own question, and is saved before it is finished", async () => {
    const user = userEvent.setup();
    load(makeCollection({ form: null }));
    const save = vi.spyOn(collectApi, "saveForm").mockResolvedValue(makeForm({ finished_at: null }));
    const finish = vi.spyOn(collectApi, "finishForm").mockResolvedValue(makeCollection());
    render(<FormStep plan={PLAN} />);
    await user.click(await screen.findByRole("radio", { name: /Quick/ }));
    await user.click(button("+ Add a question"));
    await user.type(screen.getByLabelText("Question"), "Market day");
    await user.click(button("Add this question"));
    await user.click(button("Try the form"));
    const tried = within(screen.getByRole("dialog", { name: "Try the form" }));
    expect(tried.getByLabelText("Market day, Village 1")).toBeInTheDocument();
    expect(tried.queryByLabelText("Distribution site, Village 1")).toBeNull();
    await user.click(tried.getByRole("button", { name: "Close" }));
    await user.click(button("Finish the form"));
    expect(save).toHaveBeenCalledWith(PLAN.id, {
      based_on: "quick",
      fields: ["population"],
      required: ["population"],
      own_questions: [{ label: "Market day", kind: "text", required: false, options: [] }],
    });
    expect(finish).toHaveBeenCalledOnce();
    expect(window.location.hash).toBe("#/p/mp_test/answers");
  });

  it("keeps a change when the page is left without finishing", async () => {
    const user = userEvent.setup();
    load(makeCollection({ form: null }));
    const save = vi.spyOn(collectApi, "saveForm").mockResolvedValue(makeForm({ finished_at: null }));
    const page = render(<FormStep plan={PLAN} />);
    await screen.findByRole("radio", { name: /Quick/ });
    page.unmount();
    expect(save).not.toHaveBeenCalled(); // only looked at
    const again = render(<FormStep plan={PLAN} />);
    await user.click(await screen.findByRole("radio", { name: /Quick/ }));
    again.unmount();
    expect(save).toHaveBeenCalledExactlyOnceWith(PLAN.id, expect.objectContaining({ based_on: "quick" }));
  });

  it("the form can be tried out to its end, and nothing of it is sent or kept", async () => {
    const user = userEvent.setup();
    load(makeCollection({ form: null }));
    const save = vi.spyOn(collectApi, "saveForm");
    render(<FormStep plan={PLAN} />);
    await user.click(await screen.findByRole("button", { name: "Try the form" }));
    const tried = within(screen.getByRole("dialog", { name: "Try the form" }));
    await user.click(tried.getByRole("button", { name: "2. Villages" }));
    await user.type(tried.getByLabelText("People living there, Village 1"), "120");
    await user.click(tried.getByRole("button", { name: "3. Check and send" }));
    expect(tried.getByRole("button", { name: "Send my answer" })).toBeDisabled();
    await user.click(tried.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it("only a question that is asked can be one that must be answered", async () => {
    const user = userEvent.setup();
    load(makeCollection({ form: null }));
    vi.spyOn(collectApi, "saveForm").mockResolvedValue(makeForm({ finished_at: null }));
    const page = render(<FormStep plan={PLAN} />);
    const must = () => screen.queryByLabelText("Vehicle must be answered");
    await screen.findByRole("checkbox", { name: "Vehicle" });
    expect(must()).not.toBeChecked();
    await user.click(screen.getByRole("checkbox", { name: "Vehicle" }));
    expect(must()).toBeNull();
    page.unmount(); // saves
  });

  it("a choice needs two answers to choose from", async () => {
    const user = userEvent.setup();
    load(makeCollection({ form: null }));
    render(<FormStep plan={PLAN} />);
    await user.click(await screen.findByRole("button", { name: "+ Add a question" }));
    await user.type(screen.getByLabelText("Question"), "Water");
    await user.selectOptions(screen.getByLabelText("Kind of answer"), "choice");
    await user.type(screen.getByLabelText(/Answers to choose from/), "River");
    expect(button("Add this question")).toBeDisabled();
    await user.type(screen.getByLabelText(/Answers to choose from/), "{Enter}Well");
    expect(button("Add this question")).toBeEnabled();
  });

  it("stays as it is once somebody has started", async () => {
    load(makeCollection({ areas: [makeArea({ state: "started", round: 1 })] }));
    render(<FormStep plan={PLAN} />);
    expect(await screen.findByRole("button", { name: "Change the form" })).toBeDisabled();
    expect(screen.getAllByText(LAYOUT.sites[0]!.label).length).toBeGreaterThan(0);
  });
});

const showAnswers = (area?: string, plan = PLAN) => {
  const onChange = vi.fn(() => Promise.resolve());
  return { onChange, ...render(<AnswersStep plan={plan} area={area} onChange={onChange} />) };
};
const panelOf = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(await screen.findByRole("button", { name }));
  return within(screen.getByRole("dialog", { name }));
};

describe("the day to answer by", () => {
  const NO_DAY = makeCollection({
    deadline: null,
    links_are_ready: false,
    areas: [makeArea({ state: "no_link_yet", token: null })],
  });

  it("is kept when the page is left at once, without any Save", async () => {
    load(NO_DAY);
    const save = vi.spyOn(collectApi, "setCollection").mockResolvedValue(makeCollection());
    const page = showAnswers();
    expect(await screen.findByText("Needs a deadline")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Answer by/), { target: { value: "2099-01-31" } });
    page.unmount();
    expect(save).toHaveBeenCalledExactlyOnceWith(PLAN.id, { deadline: "2099-01-31", message: null });
  });

  it("brings the links at once, and becomes one line", async () => {
    const user = userEvent.setup();
    load(NO_DAY);
    vi.spyOn(collectApi, "setCollection").mockResolvedValue(makeCollection({ deadline: "2099-01-31" }));
    showAnswers();
    fireEvent.change(await screen.findByLabelText(/Answer by/), { target: { value: "2099-01-31" } });
    fireEvent.blur(screen.getByLabelText(/Answer by/));
    expect(await screen.findByRole("button", { name: "Copy the message" })).toBeInTheDocument();
    await user.click(button("Done"));
    expect(screen.queryByLabelText(/Answer by/)).toBeNull();
    expect(screen.getByText("31 January 2099")).toBeInTheDocument();
    await user.click(button("Change"));
    expect(screen.getByLabelText(/Answer by/)).toHaveValue("2099-01-31");
  });

  it("is not saved in the past, but a message without a day is", async () => {
    load(NO_DAY);
    const save = vi.spyOn(collectApi, "setCollection").mockResolvedValue(NO_DAY);
    showAnswers();
    const day = await screen.findByLabelText(/Answer by/);
    fireEvent.change(day, { target: { value: "2020-01-31" } });
    fireEvent.blur(day);
    expect(screen.getByText("Choose today or a later day.")).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(day, { target: { value: "" } });
    fireEvent.change(screen.getByLabelText(/A word for everybody/), { target: { value: "Please count" } });
    fireEvent.blur(screen.getByLabelText(/A word for everybody/));
    await waitFor(() =>
      expect(save).toHaveBeenCalledExactlyOnceWith(PLAN.id, { deadline: null, message: "Please count" }),
    );
  });

  it("waits for the form", async () => {
    load(makeCollection({ ...NO_DAY, form: makeForm({ finished_at: null }) }));
    showAnswers();
    expect(await screen.findByText("The form is not finished.")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Answer by/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy the message" })).toBeNull();
  });
});

describe("the people", () => {
  const AMINA = { name: "Amina Demo", source: "hcm", hcm_user_id: "u-1", roles: ["TEAM_SUPERVISOR"] } as const;
  const BRUNO = { ...AMINA, name: "Bruno Demo", hcm_user_id: "u-2", roles: [] };
  const knows = (...people: Candidate[]) =>
    vi.spyOn(collectApi, "candidates").mockResolvedValue([{ boundary_code: "TST_HA_B", people }]);

  it("are shown with where the name comes from, not as boxes to fill in", async () => {
    load(makeCollection({ areas: [makeArea({ person_name: "Amina Demo", person_source: "hcm" })] }));
    showAnswers();
    expect(await screen.findByText("Amina Demo · from HCM")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText(/Excel/)).toBeNull(); // nobody is missing
  });

  it("who is known is filled in with one click", async () => {
    const user = userEvent.setup();
    load(makeCollection());
    knows({ ...AMINA, roles: [] });
    const fill = vi.spyOn(collectApi, "fillPeople").mockResolvedValue(makeCollection({ areas: [makeArea()] }));
    showAnswers();
    expect(await screen.findByText("We know who works in 1 health area without a person.")).toBeInTheDocument();
    await user.click(button("Fill it in"));
    expect(fill).toHaveBeenCalledExactlyOnceWith(PLAN.id);
    await waitFor(() => expect(screen.queryByText(/We know who works/)).toBeNull());
  });

  it("two people are a choice, with their roles", async () => {
    const user = userEvent.setup();
    load(makeCollection());
    knows({ ...AMINA, roles: [...AMINA.roles] }, BRUNO);
    const save = vi.spyOn(collectApi, "setPerson").mockResolvedValue(makeArea());
    showAnswers();
    expect(await screen.findByText("2 people to choose from")).toBeInTheDocument();
    expect(screen.queryByText(/We know who works/)).toBeNull();
    await user.click(button("Choose a person"));
    await user.click(button(/Amina Demo.*Team supervisor · from HCM/));
    expect(save).toHaveBeenCalledExactlyOnceWith(PLAN.id, "ca_b", { hcm_user_id: "u-1" });
  });

  it("a name can always be typed", async () => {
    const user = userEvent.setup();
    load(makeCollection());
    const save = vi.spyOn(collectApi, "setPerson").mockResolvedValue(makeArea());
    showAnswers();
    const panel = await panelOf(user, "HA Beta");
    expect(panel.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.type(panel.getByLabelText("Person for HA Beta"), " Second Person {Enter}");
    expect(save).toHaveBeenCalledExactlyOnceWith(PLAN.id, "ca_b", { person_name: "Second Person" });
  });

  it("changing somebody is one step further, so it does not happen by accident", async () => {
    const user = userEvent.setup();
    load(makeCollection());
    const save = vi.spyOn(collectApi, "setPerson").mockResolvedValue(makeArea());
    showAnswers();
    const panel = await panelOf(user, "HA Alpha");
    expect(panel.getByText("Test Person")).toBeInTheDocument();
    expect(panel.queryByRole("textbox")).toBeNull();
    await user.click(panel.getByRole("button", { name: "Change" }));
    expect(panel.getByText(/Another person gets a new link/)).toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: "Take this person off" }));
    expect(save).toHaveBeenCalledExactlyOnceWith(PLAN.id, "ca_a", { person_name: null });
  });

  it("the link can be copied for one, and shown where copying is not allowed", async () => {
    const user = userEvent.setup();
    load(makeCollection());
    showAnswers();
    await user.click(await screen.findByRole("button", { name: "Copy the message" }));
    expect(await navigator.clipboard.readText()).toContain("#/fill/test-link-code");
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("not allowed"));
    await user.click(button(/Cop/));
    expect(await screen.findByLabelText("Copy this text")).toHaveValue(await navigator.clipboard.readText());
  });

  it("or all messages at once, each with its own link", async () => {
    const user = userEvent.setup();
    const second = makeArea({ id: "ca_b", boundary_name: "HA Beta", person_name: "Bruno Demo", token: "other-code" });
    load(makeCollection({ areas: [makeArea(), second, makeArea({ id: "ca_c", state: "started" })] }));
    showAnswers();
    await user.click(await screen.findByRole("button", { name: "Copy all 2 messages" }));
    const text = await navigator.clipboard.readText();
    expect(text).toContain("--- To Bruno Demo, HA Beta ---");
    expect(text).toContain("#/fill/other-code");
    expect(text.match(/Hello/g)).toHaveLength(2);
  });
});

describe("the answers", () => {
  const sent = makeArea({ state: "submitted", submitted_at: "2026-12-24T09:00:00Z", round: 1 });
  it("opens the link and the numbers beside the list, without leaving it", async () => {
    const user = userEvent.setup();
    window.location.hash = "#/p/mp_test/answers";
    load(makeCollection());
    showAnswers();
    const panel = await panelOf(user, "HA Alpha");
    expect(panel.getByRole("button", { name: "Copy the message" })).toBeInTheDocument();
    expect(panel.getByRole("button", { name: "Switch off" })).toBeInTheDocument();
    expect(panel.getByText("0 of 3")).toBeInTheDocument();
    expect(panel.getByText("1,000")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.hash).toBe("#/p/mp_test/answers");
  });

  it("the numbers above choose what the list shows", async () => {
    const user = userEvent.setup();
    load(makeCollection({ areas: [makeArea({ id: "ca_b", boundary_name: "HA Beta", state: "nobody" }), sent] }));
    showAnswers();
    const names = () => screen.getAllByRole("rowheader").map((h) => h.textContent);
    expect((await screen.findAllByRole("rowheader")).length).toBe(2);
    expect(names()[0]).toContain("HA Alpha"); // sent, so it comes first
    expect(screen.getByRole("button", { name: /^Late/ })).toBeDisabled();
    await user.click(button(/^Needs a person/));
    expect(names()).toHaveLength(1);
    expect(names()[0]).toContain("HA Beta");
    await user.click(screen.getAllByRole("button", { name: /Show all/ })[0]!);
    expect(names()).toHaveLength(2);
  });

  it("builds only from accepted answers", async () => {
    load(makeCollection({ areas: [sent] }));
    showAnswers();
    expect(await screen.findByRole("button", { name: "Build my first plan" })).toBeDisabled();
    await userEvent.click(row("HA Alpha").getByRole("button", { name: "Look at it" }));
    expect(window.location.hash).toBe("#/p/mp_test/answers?area=ca_a");
  });

  it("checks the figures once, then makes the first plan and opens it", async () => {
    const rates = vi.spyOn(api, "rates").mockResolvedValue([makeRate("agent_day_cost", 6)]);
    load(makeCollection({ areas: [makeArea({ ...sent, state: "accepted" }), makeArea({ id: "ca_b" })] }));
    const build = vi.spyOn(collectApi, "build").mockResolvedValue(makeSummary({}));
    const { onChange } = showAnswers();
    expect(await screen.findByText(/the other 1 are marked as missing/)).toBeInTheDocument();
    expect(rates).not.toHaveBeenCalled();
    await userEvent.click(button("Build my first plan"));
    expect(await screen.findByRole("heading", { name: "Check the figures" })).toBeInTheDocument();
    await userEvent.click(button("Not yet, back to the answers"));
    expect(screen.queryByRole("heading", { name: "Check the figures" })).toBeNull();
    await userEvent.click(button("Build my first plan"));
    await screen.findByRole("heading", { name: "Check the figures" });
    expect(build).not.toHaveBeenCalled();
    await userEvent.click(button("Build my first plan"));
    expect(build).toHaveBeenCalledWith(PLAN.id);
    expect(onChange).toHaveBeenCalledOnce();
    expect(window.location.hash).toBe("#/p/mp_test/plan");
  });

  it("says that an accepted answer is not in the plan yet", async () => {
    load(makeCollection({ areas: [makeArea({ ...sent, state: "accepted" })] }));
    showAnswers(undefined, makePlan({ data_source: "collect" }));
    expect(await screen.findByText("1 accepted answer not in the plan yet.")).toBeInTheDocument();
    const build = vi.spyOn(collectApi, "build").mockResolvedValue(makeSummary({}));
    await userEvent.click(button("Make the plan again")); // the figures were checked before the first plan
    expect(build).toHaveBeenCalledWith(PLAN.id);
  });

  it("points out a site at 0 km from the depot", async () => {
    load(makeCollection({ areas: [sent] }));
    const answer = makeAnswer();
    const [round] = answer.rounds;
    const answers = { ...round!.answers, sites: [{ name: "School", depot_distance_km: 0 }] };
    vi.spyOn(collectApi, "answer").mockResolvedValue({ ...answer, rounds: [{ ...round!, answers }] });
    showAnswers("ca_a");
    expect(await screen.findByText("0 km from the depot, so transport costs nothing: School.")).toBeInTheDocument();
  });

  it("shows what to look at, and sends it back with a comment", async () => {
    const user = userEvent.setup();
    load(makeCollection({ areas: [sent] }));
    vi.spyOn(collectApi, "answer").mockResolvedValue(makeAnswer());
    const back = vi.spyOn(collectApi, "sendBack").mockResolvedValue(sent);
    showAnswers("ca_a");
    expect(await screen.findByText("Very different from the last campaign: Kalgoa 1.")).toBeInTheDocument();
    expect(screen.getByText("1 village HCM does not have: New Kalgoa.")).toBeInTheDocument();
    expect(screen.getByText("Nobody lives in: Kalgoa 2.")).toBeInTheDocument();
    expect(row("Kalgoa 1").getByText("3,000")).toBeInTheDocument();
    await user.click(button("Send it back…"));
    expect(button("Send it back")).toBeDisabled();
    await user.type(screen.getByRole("textbox"), "Count again");
    await user.click(button("Send it back"));
    expect(back).toHaveBeenCalledWith(PLAN.id, "ca_a", "Count again");
  });

  it("shows where a new village is, and that it is outside", async () => {
    load(makeCollection({ areas: [sent] }));
    vi.spyOn(collectApi, "answer").mockResolvedValue(makeAnswer());
    showAnswers("ca_a");
    expect(await screen.findByText("Outside HA Alpha on HCM's map: New Kalgoa.")).toBeInTheDocument();
    expect(row("^New Kalgoa").getByText("10.123456")).toBeInTheDocument(); // every digit
  });

  it("an accepted answer needs nothing more, and can only be opened again on purpose", async () => {
    const user = userEvent.setup();
    const accepted = makeArea({ ...sent, state: "accepted", in_plan: true });
    load(makeCollection({ areas: [accepted] }));
    vi.spyOn(collectApi, "answer").mockResolvedValue(makeAnswer({ area: accepted }));
    const back = vi.spyOn(collectApi, "sendBack").mockResolvedValue(sent);
    showAnswers("ca_a");
    expect(await screen.findByText(/This answer is accepted/)).toBeInTheDocument();
    expect(screen.getByText(/It is in the plan/)).toBeInTheDocument();
    expect(screen.queryByText("Look at these first")).toBeNull();
    expect(screen.queryByRole("button", { name: /Send it back|Accept/ })).toBeNull();
    await user.click(button("Found a mistake? Ask for a correction"));
    expect(screen.getByText(/this health area is left out/)).toBeInTheDocument();
    await user.type(screen.getByRole("textbox"), "Count again");
    await user.click(button("Ask for a correction"));
    expect(back).toHaveBeenCalledWith(PLAN.id, "ca_a", "Count again");
  });

  it("a final plan has nothing to decide", async () => {
    load(makeCollection({ areas: [sent] }));
    vi.spyOn(collectApi, "answer").mockResolvedValue(makeAnswer());
    showAnswers("ca_a", makePlan({ data_source: "collect", status: "final" }));
    expect(await screen.findByText(/The plan is final/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Send it back|Accept/ })).toBeNull();
  });
});
