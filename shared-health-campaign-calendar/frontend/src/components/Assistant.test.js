import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { campaign, day } from "../../tests/features/calendar-view/fixtures";

jest.mock("../telemetry", () => ({
  track: jest.fn(),
  EVENTS: jest.requireActual("../telemetry/events").EVENTS,
}));
// Messages stay as keys, as in every test, except the words Kalenda looks for in a question.
jest.mock("react-i18next", () => {
  const en = jest.requireActual("../localization/en").default;
  const t = (key) => (key.startsWith("SHCC_KALENDA_WORDS_") ? en[key] : key);
  return { useTranslation: () => ({ t }) };
});
jest.mock("../features/calendar-view/dates", () => {
  const actual = jest.requireActual("../features/calendar-view/dates");
  return { ...actual, todayDay: () => actual.mk(2027, 1, 3) };
});

const { track, EVENTS } = require("../telemetry");
const Assistant = require("./Assistant").default;
const { Buddy } = require("./Assistant");

const countries = [
  { key: "nigeria", name: "Nigeria" },
  { key: "chad", name: "Chad" },
];
const campaigns = [
  campaign(), // Nigeria, 1–5 Feb 2027: running on 3 Feb
  campaign({ id: "c2", disease: "malaria", rounds: [{ s: day("2027-02-10"), e: day("2027-02-12") }, { s: day("2027-03-10"), e: day("2027-03-12") }] }),
];

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
const show = (props = {}) => {
  const ui = (p) => (
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <Assistant {...p} />
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  );
  const view = render(ui(props));
  return { ...view, rerender: (p) => view.rerender(ui(p)) };
};
const openChat = () => fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_OPEN" }));
const field = () => screen.getByRole("textbox");
const askAndWait = (text) => {
  fireEvent.change(field(), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_SEND" }));
  act(() => jest.advanceTimersByTime(600));
};

beforeEach(() => {
  jest.useFakeTimers();
  track.mockClear();
});
afterEach(() => {
  jest.useRealTimers();
  delete window.speechSynthesis;
  delete window.SpeechSynthesisUtterance;
  delete window.SpeechRecognition;
});

describe("Assistant", () => {
  it("opens with a greeting and suggestions for every country, ready to type", () => {
    show({ campaigns, countries });
    openChat();
    expect(screen.getByRole("dialog", { name: "SHCC_KALENDA" })).toBeInTheDocument();
    expect(screen.getByText(/SHCC_KALENDA_HELLO$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "SHCC_KALENDA_ASK_POLIO" })).toBeInTheDocument();
    expect(screen.getByLabelText("SHCC_KALENDA_PLACEHOLDER")).toHaveFocus();
    // The opener steps aside while the chat is open.
    expect(screen.queryByRole("button", { name: "SHCC_KALENDA_OPEN" })).not.toBeInTheDocument();
  });

  it("answers from the calendar's campaigns, with a card of dated rows and a way to see them all", () => {
    show({ campaigns, countries });
    openChat();
    fireEvent.change(field(), { target: { value: "  What runs this month in Nigeria? " } });
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_SEND" }));
    expect(screen.getByText("What runs this month in Nigeria?")).toBeInTheDocument();
    expect(screen.getByText("SHCC_KALENDA_TYPING")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "SHCC_KALENDA_ASK_TODAY" })).not.toBeInTheDocument();
    act(() => jest.advanceTimersByTime(600));
    expect(screen.getByText("SHCC_KALENDA_SUM")).toBeInTheDocument();
    expect(field()).toHaveValue("");
    const card = document.querySelector(".kal-card");
    expect(within(card).getByText("Nigeria")).toBeInTheDocument();
    expect(within(card).getAllByText("nOPV2")).toHaveLength(4);
    expect(within(card).getByText("SHCC_KALENDA_ROUND_UNTIL")).toBeInTheDocument();
    expect(within(card).getAllByText("SHCC_KALENDA_LAST_DAY")).toHaveLength(2);
    fireEvent.click(within(card).getByRole("button", { name: "SHCC_KALENDA_SEE_ALL_MANY" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/country/nigeria");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("answers today's, the next and who-runs questions, and says when nothing is on", () => {
    show({ campaigns, countries, place: "Nigeria", here: "nigeria" });
    openChat();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_ASK_TODAY_IN" }));
    act(() => jest.advanceTimersByTime(600));
    expect(screen.getByText("SHCC_KALENDA_TODAY_N_ONE")).toBeInTheDocument();
    expect(screen.getByText("SHCC_KALENDA_RUNNING_UNTIL")).toBeInTheDocument();
    askAndWait("Who runs campaigns here?");
    expect(screen.getByText("SHCC_KALENDA_WHO_ONE")).toBeInTheDocument();
    expect(screen.getByText("Org A")).toBeInTheDocument();
    askAndWait("Campaigns in Chad in May");
    expect(screen.getByText("SHCC_KALENDA_NONE")).toBeInTheDocument();
    // The answer for every country opens the all-countries calendar.
    askAndWait("Anything everywhere?");
    fireEvent.click(screen.getAllByRole("button", { name: "SHCC_KALENDA_SEE_ALL_MANY" }).pop());
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/all$/);
  });

  it("says honestly when it has nothing to answer from, ignores an empty question, and uses the page's own reply", () => {
    show({ notYetKey: "SHCC_OTHER_REPLY" });
    openChat();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_SEND" }));
    expect(screen.queryByText("SHCC_KALENDA_TYPING")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_ASK_WHO" }));
    act(() => jest.advanceTimersByTime(600));
    expect(screen.getByText("SHCC_OTHER_REPLY")).toBeInTheDocument();
  });

  it("starts a new chat", () => {
    show({ campaigns, countries });
    openChat();
    askAndWait("What runs today?");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_RESET" }));
    expect(screen.queryByText("What runs today?")).not.toBeInTheDocument();
    expect(field()).toHaveFocus();
  });

  it("takes thumbs up or down, thanks the person, and counts it without the question", () => {
    show({ campaigns, countries });
    openChat();
    askAndWait("What runs today?");
    const up = screen.getByRole("button", { name: "SHCC_KALENDA_HELPFUL" });
    fireEvent.click(up);
    expect(up).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status")).toHaveTextContent("SHCC_KALENDA_THANKS");
    expect(track).toHaveBeenCalledWith(EVENTS.KALENDA_FEEDBACK, { outcome: "helpful" });
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_NOT_HELPFUL" }));
    expect(track).toHaveBeenLastCalledWith(EVENTS.KALENDA_FEEDBACK, { outcome: "not_helpful" });
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_NOT_HELPFUL" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(track).toHaveBeenCalledTimes(2);
  });

  it("reads an answer aloud, marking each word, and stops reading", () => {
    const spoken = [];
    window.speechSynthesis = { speak: jest.fn((u) => spoken.push(u)), cancel: jest.fn() };
    window.SpeechSynthesisUtterance = function Utterance(text) {
      this.text = text;
    };
    show({ campaigns, countries });
    openChat();
    askAndWait("What runs today?");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_LISTEN" }));
    expect(spoken[0].text).toBe("SHCC_KALENDA_TODAY_N_ONE");
    expect(document.querySelector(".kal-msg.is-reading")).not.toBeNull();
    act(() => spoken[0].onboundary({ name: "word", charIndex: 5, charLength: 7 }));
    expect(document.querySelector(".kal-word")).toHaveTextContent("KALENDA");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_STOP_READING" }));
    expect(document.querySelector(".kal-word")).toBeNull();
    expect(screen.getByRole("button", { name: "SHCC_KALENDA_LISTEN" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_LISTEN" }));
    act(() => spoken[1].onend());
    expect(document.querySelector(".kal-msg.is-reading")).toBeNull();
  });

  it("leaves out Listen and the microphone where the browser cannot speak or listen", () => {
    show({ campaigns, countries });
    openChat();
    askAndWait("What runs today?");
    expect(screen.queryByRole("button", { name: "SHCC_KALENDA_LISTEN" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "SHCC_KALENDA_MIC" })).not.toBeInTheDocument();
  });

  it("takes the question by voice where the browser can listen", () => {
    const started = [];
    window.SpeechRecognition = function Recognition() {
      this.start = () => started.push(this);
      this.stop = jest.fn(() => this.onend());
    };
    show({ campaigns, countries });
    openChat();
    const mic = screen.getByRole("button", { name: "SHCC_KALENDA_MIC" });
    fireEvent.click(mic);
    expect(screen.getByRole("button", { name: "SHCC_KALENDA_MIC_OFF" })).toHaveAttribute("aria-pressed", "true");
    expect(field()).toHaveAttribute("placeholder", "SHCC_KALENDA_LISTENING");
    act(() => started[0].onresult({ results: [[{ transcript: "polio" }], [{ transcript: "in March" }]] }));
    expect(field()).toHaveValue("polio in March");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_MIC_OFF" }));
    expect(started[0].stop).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "SHCC_KALENDA_MIC" })).toHaveAttribute("aria-pressed", "false");
    expect(field()).toHaveFocus();
  });

  it("speaks about the country on screen, and says when the page changes", () => {
    const { rerender } = show({ place: "Nigeria" });
    openChat();
    expect(screen.getByRole("button", { name: "SHCC_KALENDA_ASK_TODAY_IN" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("SHCC_KALENDA_PLACEHOLDER_PLACE")).toBeInTheDocument();
    rerender({ place: "Chad" });
    expect(screen.queryByText("SHCC_KALENDA_NOW_PLACE")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_KALENDA_ASK_NEXT_IN" }));
    act(() => jest.advanceTimersByTime(600));
    rerender({ place: null });
    expect(screen.getByText("SHCC_KALENDA_NOW_ALL")).toBeInTheDocument();
    rerender({ place: "Chad" });
    expect(screen.getByText("SHCC_KALENDA_NOW_PLACE")).toBeInTheDocument();
  });

  it("closes with Escape or Close, giving focus back to the opener", () => {
    show();
    openChat();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "SHCC_KALENDA_OPEN" })).toHaveFocus();
    openChat();
    fireEvent.keyDown(window, { key: "a" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CLOSE" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "SHCC_KALENDA_OPEN" })).toHaveFocus();
  });

  it("waves while the opener is hovered or focused", () => {
    const { container } = show();
    const opener = screen.getByRole("button", { name: "SHCC_KALENDA_OPEN" });
    fireEvent.mouseEnter(opener);
    expect(container.querySelector(".kal-bud.is-waving")).not.toBeNull();
    fireEvent.mouseLeave(opener);
    expect(container.querySelector(".kal-bud.is-waving")).toBeNull();
    fireEvent.focus(opener);
    expect(container.querySelector(".kal-bud.is-waving")).not.toBeNull();
    fireEvent.blur(opener);
    expect(container.querySelector(".kal-bud.is-waving")).toBeNull();
  });
});

describe("Buddy", () => {
  it("looks towards the pointer", () => {
    const raf = jest.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb();
      return 1;
    });
    const { container } = render(<Buddy />);
    container.querySelector("svg").getBoundingClientRect = () => ({ left: 0, top: 0, width: 56, height: 56 });
    // jsdom's pointer events carry no coordinates, so a mouse event stands in.
    act(() => {
      window.dispatchEvent(new MouseEvent("pointermove", { clientX: 500, clientY: 25 }));
    });
    expect(container.querySelector("g g").getAttribute("transform")).toMatch(/^translate\(1\.80 /);
    raf.mockRestore();
  });
});
