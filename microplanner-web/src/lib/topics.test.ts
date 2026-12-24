import { describe, expect, it } from "vitest";
import { makeIssue } from "../test/fixtures";
import { canAnswerTogether, fineWords, openTopics, topicsOf, topicState, topicTitle } from "./topics";

const fix = { command: "set_override", location_id: "loc_1", field: "population", value: 900 };
const desk = (id: string, more = {}) =>
  makeIssue({ id, step: "decision", rule: "source_gap_golden", suggested_fix: fix, ...more });
const note = (id: string, more = {}) => makeIssue({ id, step: "decision", rule: "unreadable_number", ...more });

describe("topicsOf", () => {
  it("makes one topic of each kind of question, what changes the plan first and the field team last", () => {
    const topics = topicsOf([makeIssue({ id: "f1" }), note("n1"), desk("d1"), desk("d2")]);
    expect(topics.map((t) => [t.group, t.title, t.open.length])).toEqual([
      ["plan", "2 villages differ from the last campaign", 2],
      ["good", "Numbers that could not be read", 1],
      ["field", "One site could use a better vehicle", 1],
    ]);
  });

  it("puts a topic that stops the plan first", () => {
    const topics = topicsOf([desk("d1"), note("n1", { severity: "blocking" })]);
    expect(topics.map((t) => [t.rule, t.must])).toEqual([
      ["unreadable_number", true],
      ["source_gap_golden", false],
    ]);
  });

  it("keeps what a person answered, and leaves out what the engine closed", () => {
    const [topic] = topicsOf([
      desk("d1"),
      desk("d2", { status: "rejected", decided_by: "u_test" }),
      desk("d3", { status: "accepted", decided_by: "engine" }),
    ]);
    expect(topic?.answered.map((i) => i.id)).toEqual(["d2"]);
    expect(topic && topicState(topic)).toBe("1 of 2");
  });

  it("moves an answer that is only for now to the field team, still open", () => {
    const [topic] = topicsOf([
      desk("d1", { status: "rejected", decided_by: "u_test", asked_team_at: "2026-12-23T12:00:00Z" }),
    ]);
    expect(topic?.group).toBe("field");
    expect(topic?.open).toHaveLength(1);
    expect(topic && topicState(topic)).toBe("With the team");
  });

  it("says when a topic is done", () => {
    const topics = topicsOf([desk("d1", { status: "accepted", decided_by: "u_test" })]);
    expect(openTopics(topics)).toEqual([]);
    expect(topics.map(topicState)).toEqual(["Done"]);
  });
});

describe("canAnswerTogether", () => {
  const together = (issues: Parameters<typeof topicsOf>[0]) => {
    const [topic] = topicsOf(issues);
    return topic && canAnswerTogether(topic, issues);
  };

  it("offers yes and no when every question has a ready answer", () => {
    expect(together([desk("d1"), desk("d2")])).toEqual({ yes: true, no: true });
  });

  it("offers only one answer when there is nothing to refuse", () => {
    expect(together([note("n1"), note("n2")])).toEqual({ yes: true, no: false });
  });

  it("does not offer it for one question, or when a value must be entered", () => {
    expect(together([desk("d1")])).toEqual({ yes: false, no: false });
    const depot = (id: string) => note(id, { rule: "default_value_used" });
    expect(together([depot("a"), depot("b")])).toEqual({ yes: false, no: false });
  });

  it("does not offer it when the server would also answer questions of another topic", () => {
    const asked = desk("d3", { asked_team_at: "2026-12-23T12:00:00Z" });
    expect(together([desk("d1"), desk("d2"), asked])).toEqual({ yes: false, no: false });
  });
});

it("says what nothing to do means", () => {
  expect(fineWords("unreadable_number")).toBe("This is fine");
  expect(fineWords("area_missing_from_file", 12)).toBe("None of the 12 is in this campaign");
});

it("has a title for a rule this app does not know yet", () => {
  expect(topicTitle("brand_new_rule", 3)).toBe("brand new rule (3)");
});
