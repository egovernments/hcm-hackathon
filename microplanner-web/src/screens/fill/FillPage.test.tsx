import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../api/client";
import { fillApi } from "../../api/collect";
import { LAYOUT, makeFill, makeQuestion, OFFERED } from "../../test/collectFixtures";
import { FillPage } from "./FillPage";

const TOKEN = "ca_a.1.sig";
const FULL = {
  sites: [{ name: "School" }],
  villages: { TST_A_V1: { population: 900, site: "School" } },
  new_villages: [],
  empty: ["TST_A_V2"],
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });

function open(...form: Parameters<typeof makeFill>) {
  vi.spyOn(fillApi, "open").mockResolvedValue(makeFill(...form));
  const save = vi.spyOn(fillApi, "save").mockImplementation((_, n) => Promise.resolve({ save_number: n + 1 }));
  render(<FillPage token={TOKEN} />);
  return save;
}

describe("the page behind a link", () => {
  afterEach(() => vi.restoreAllMocks());

  it("goes from an empty form to an answer that is sent", async () => {
    const user = userEvent.setup();
    const save = open();
    const submit = vi
      .spyOn(fillApi, "submit")
      .mockImplementation((_, __, answers) =>
        Promise.resolve(makeFill({ state: "submitted", can_edit: false, answers })),
      );
    await user.type(await screen.findByLabelText("Name of a site"), "School{Enter}");
    await user.click(button("Truck (6 t)"));
    await user.click(button("Next: villages"));

    await user.type(screen.getByLabelText("People living there, Kalgoa 1"), "1 900");
    expect(screen.getByText(/1,000 people in the last campaign: 90% more now/)).toBeInTheDocument();
    await user.click(within(screen.getByRole("group", { name: "Distribution site, Kalgoa 1" })).getByText("School"));
    await user.click(button("3. Check and send"));
    expect(screen.getByText("1 thing to do before you can send")).toBeInTheDocument();
    await user.click(button("Go to Kalgoa 2"));
    await user.click(screen.getByLabelText("Nobody lives in Kalgoa 2"));
    expect(screen.queryByLabelText("People living there, Kalgoa 2")).toBeNull(); // nothing more to ask
    await user.click(button("Next: check and send"));
    await waitFor(() => expect(screen.getByText(/Everything is saved/)).toBeInTheDocument());
    await user.click(button("Send my answer"));

    expect(await screen.findByText("Your answer is sent.")).toBeInTheDocument();
    const [token, number, sent] = submit.mock.calls[0]!;
    expect([token, number]).toEqual([TOKEN, save.mock.calls.length]); // the number of the newest copy
    expect(sent).toEqual({
      sites: [{ name: "School", transport_mode: "truck_6t" }],
      villages: { TST_A_V1: { population: 1900, site: "School" } },
      new_villages: [],
      empty: ["TST_A_V2"],
    });
    expect(screen.queryByRole("button", { name: /Next|Send/ })).toBeNull(); // only to read
  });

  it("asks about a depot at 0 km, which often means that nobody knows", async () => {
    const user = userEvent.setup();
    const depot = makeQuestion({
      key: "depot_distance_km",
      label: "Distance from the depot",
      required: false,
      unit: "km",
    });
    open({ answers: FULL, layout: { ...LAYOUT, sites: [{ ...depot, minimum: 0 }] } });
    const input = await screen.findByLabelText("Distance from the depot, School");
    expect(screen.queryByText(/0 km means/)).toBeNull();
    await user.type(input, "0");
    expect(screen.getByText(/0 km means that the goods are already at this site/)).toBeInTheDocument();
    await user.type(input, "{Backspace}12");
    expect(screen.queryByText(/0 km means/)).toBeNull();
  });

  it("adds a village HCM does not have, but not twice", async () => {
    const user = userEvent.setup();
    open({ answers: FULL });
    await user.click(await screen.findByRole("button", { name: "2. Villages" }));
    const name = screen.getByLabelText("Name of the village");
    await user.type(name, "kalgoa  1");
    expect(button("Add the village")).toBeDisabled();
    await user.clear(name);
    await user.type(name, "New Kalgoa{Enter}");
    expect(screen.getByLabelText("People living there, New Kalgoa")).toBeInTheDocument();
  });

  it("says what must be answered, and when it is", async () => {
    const user = userEvent.setup();
    open({ answers: { ...FULL, villages: {} } });
    await user.click(await screen.findByRole("button", { name: "2. Villages" }));
    const asked = within(screen.getByRole("group", { name: "About Kalgoa 1" }));
    expect(asked.getByText("2 required answers left: People living there, Distribution site")).toBeInTheDocument();
    expect(asked.getAllByText("Required")).toHaveLength(2);
    expect(asked.getByText("Optional: only if you know it")).toBeInTheDocument();
    await user.type(asked.getByLabelText("People living there, Kalgoa 1"), "9oo");
    expect(asked.getAllByText("Required")).toHaveLength(2); // a typing error is no answer
    await user.clear(asked.getByLabelText("People living there, Kalgoa 1"));
    await user.type(asked.getByLabelText("People living there, Kalgoa 1"), "900");
    expect(asked.getByText("1 required answer left: Distribution site")).toBeInTheDocument();
    await user.click(asked.getByRole("button", { name: "School" }));
    expect(asked.getByText("✓ Every required answer is given")).toBeInTheDocument();
    expect(asked.queryByText("Required")).toBeNull();
  });

  it("asks where a new village is, also when the form does not ask it of the others", async () => {
    const user = userEvent.setup();
    open({ answers: FULL });
    await user.click(await screen.findByRole("button", { name: "2. Villages" }));
    expect(screen.queryByRole("group", { name: /^Position/ })).toBeNull();
    await user.type(screen.getByLabelText("Name of the village"), "New Kalgoa{Enter}");
    expect(
      screen.getByText("3 required answers left: People living there, Distribution site, Position"),
    ).toBeInTheDocument();
    const position = within(screen.getByRole("group", { name: "Position, New Kalgoa" }));
    expect(position.getByRole("button", { name: "Choose on the map" })).toBeInTheDocument();

    await user.type(position.getByLabelText("Latitude, New Kalgoa"), "10.5");
    expect(position.getByText("A position needs the latitude and the longitude")).toBeInTheDocument();
    await user.type(position.getByLabelText("Longitude, New Kalgoa"), "17");
    expect(position.getByText(/This is outside HA Alpha on HCM's map/)).toBeInTheDocument();
    await user.clear(position.getByLabelText("Longitude, New Kalgoa"));
    await user.type(position.getByLabelText("Longitude, New Kalgoa"), "15.5");
    expect(position.queryByText(/This is outside/)).toBeNull();
    expect(position.getByRole("img", { name: "Answered" })).toBeInTheDocument();
  });

  it("without an outline there is no map to choose on", async () => {
    const user = userEvent.setup();
    open({ answers: { ...FULL, new_villages: [{ name: "New Kalgoa" }] }, outline: null });
    await user.click(await screen.findByRole("button", { name: "2. Villages" }));
    expect(screen.getByLabelText("Latitude, New Kalgoa")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose on the map" })).toBeNull();
  });

  it("asks about one village at a time, first the one that is not done", async () => {
    const user = userEvent.setup();
    open({ answers: { ...FULL, empty: [] } });
    await user.click(await screen.findByRole("button", { name: "2. Villages" }));
    const asked = () => screen.getByRole("group", { name: /^About/ }).getAttribute("aria-label");
    expect(asked()).toBe("About Kalgoa 2");
    const first = button(/^Kalgoa 1/);
    expect(first).toHaveTextContent("900 people, School");
    expect(within(first).getByRole("img", { name: "Done" })).toBeInTheDocument();
    await user.click(first);
    expect(asked()).toBe("About Kalgoa 1");
    await user.click(button("Next: Kalgoa 2"));
    expect(asked()).toBe("About Kalgoa 2");
    await user.click(screen.getByLabelText("Nobody lives in Kalgoa 2"));
    expect(button("Next: check and send")).toBeInTheDocument(); // the last one is done: the same button goes on
  });

  it("Enter goes to the next village, but only when this one is done", async () => {
    const user = userEvent.setup();
    open({ layout: { sites: [], villages: [makeQuestion()], new_villages: [] } });
    const people = (village: string) => screen.queryByLabelText(`People living there, ${village}`);
    await user.click(await screen.findByLabelText("People living there, Kalgoa 1"));
    await user.keyboard("{Enter}");
    expect(people("Kalgoa 1")).toBeInTheDocument();
    await user.keyboard("120{Enter}");
    expect(people("Kalgoa 1")).toBeNull();
    expect(people("Kalgoa 2")).toBeInTheDocument();
  });

  it("finds a village in a long list by any word of its name", async () => {
    const user = userEvent.setup();
    const names = ["Kalgoa", "Têbra Mongo", "Doum", ...Array.from({ length: 9 }, (_, n) => `Village ${n}`)];
    open({
      layout: { sites: [], villages: [makeQuestion()], new_villages: [] },
      villages: names.map((name) => ({ code: name, name, last_people: null })),
    });
    await user.type(await screen.findByLabelText("Find a village"), "mon");
    expect(button("Têbra Mongo")).toBeInTheDocument();
    expect(button("Kalgoa")).toBeInTheDocument(); // the open one stays
    expect(screen.queryByRole("button", { name: "Doum" })).toBeNull();
    await user.clear(screen.getByLabelText("Find a village"));
    await user.type(screen.getByLabelText("Find a village"), "tebra m");
    expect(button("Têbra Mongo")).toBeInTheDocument();
  });

  it("an answer chosen with a button can be taken back", async () => {
    const user = userEvent.setup();
    open({ answers: FULL });
    const truck = () => screen.getByRole("button", { name: "Truck (6 t)" });
    await user.click(await screen.findByRole("button", { name: "Truck (6 t)" }));
    expect(truck()).toHaveAttribute("aria-pressed", "true");
    await user.click(truck());
    expect(truck()).toHaveAttribute("aria-pressed", "false");
  });

  describe("the position of the phone", () => {
    const degrees = OFFERED.questions.filter((q) => q.key === "lat" || q.key === "lon");
    const layout = { ...LAYOUT, villages: [...LAYOUT.villages, ...degrees] };
    const find = vi.fn<Geolocation["getCurrentPosition"]>();
    const at = (accuracy: number) =>
      ({ coords: { latitude: 10.12345678, longitude: 15.5, accuracy } }) as GeolocationPosition;
    beforeEach(() => {
      vi.stubGlobal("isSecureContext", true);
      Object.defineProperty(navigator, "geolocation", { value: { getCurrentPosition: find }, configurable: true });
    });
    afterEach(() => {
      Reflect.deleteProperty(navigator, "geolocation");
      vi.unstubAllGlobals();
      find.mockReset();
    });
    const ask = async () => {
      const user = userEvent.setup();
      open({ layout, answers: FULL });
      await user.click(await screen.findByRole("button", { name: "2. Villages" }));
      await user.click(button("Use my position for Kalgoa 1"));
      return user;
    };

    it("fills in the position, and keeps what was typed while it was looking", async () => {
      const user = await ask();
      await user.type(screen.getByLabelText("Distance to the site, Kalgoa 1"), "3");
      act(() => find.mock.calls[0]![0](at(12)));
      expect(screen.getByLabelText("Latitude, Kalgoa 1")).toHaveValue("10.123457");
      expect(screen.getByLabelText("Longitude, Kalgoa 1")).toHaveValue("15.5");
      expect(screen.getByLabelText("Distance to the site, Kalgoa 1")).toHaveValue("3");
      expect(screen.getByText("Found, to about 12 m.")).toBeInTheDocument();
    });

    it("does not use a position that is only roughly known", async () => {
      await ask();
      act(() => find.mock.calls[0]![0](at(3000)));
      expect(screen.getByLabelText("Latitude, Kalgoa 1")).toHaveValue("");
      expect(screen.getByText(/Only known to 3,000 m/)).toBeInTheDocument();
    });

    it("says what to do when it is not allowed", async () => {
      await ask();
      act(() => find.mock.calls[0]![1]!({ code: 1 } as GeolocationPositionError));
      expect(screen.getByText(/Allow it in your browser/)).toBeInTheDocument();
    });
  });

  it("does not overwrite what was changed on another device", async () => {
    const user = userEvent.setup();
    const save = open({ answers: FULL });
    save.mockRejectedValue(new ApiError(409, "changed somewhere else"));
    await user.type(await screen.findByLabelText("Name of a site"), "Church{Enter}");
    await user.click(button("Next: villages"));
    expect(await screen.findByText(/changed on another device/)).toBeInTheDocument();
    expect(button("Open the newest one")).toBeInTheDocument();
  });

  it("says so when it could not be saved, and saves with the next chance", async () => {
    const user = userEvent.setup();
    const save = open({ answers: FULL });
    save.mockRejectedValueOnce(new ApiError(0, "no connection"));
    await user.type(await screen.findByLabelText("Name of a site"), "Church{Enter}");
    await user.click(button("Next: villages"));
    expect(await screen.findByText(/Not saved yet/)).toBeInTheDocument();
    await user.click(button("1. Sites"));
    expect(await screen.findByText(/Everything is saved/)).toBeInTheDocument();
  });

  it("shows why it was sent back", async () => {
    open({ state: "sent_back", comment: "Please count Kalgoa 1 again.", answers: FULL });
    expect(await screen.findByText(/Please count Kalgoa 1 again/)).toBeInTheDocument();
  });

  it("can be passed on", async () => {
    const user = userEvent.setup();
    open();
    const pass = vi.spyOn(fillApi, "notMine").mockResolvedValue(null);
    await user.click(await screen.findByRole("button", { name: "This is not my area" }));
    await user.click(button("Tell the planner"));
    expect(await screen.findByText("Thank you")).toBeInTheDocument();
    expect(pass).toHaveBeenCalledWith(TOKEN, null);
  });

  it("a link that does not work shows no form", async () => {
    vi.spyOn(fillApi, "open").mockRejectedValue(new ApiError(404, "This link does not work any more."));
    render(<FillPage token="wrong" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("This link does not work any more.");
    expect(screen.queryByText("Next: villages")).toBeNull();
  });
});
