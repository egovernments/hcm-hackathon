import { describe, expect, it, test, vi } from "vitest";
import {
  asDropdown,
  chosenFormat,
  formReply,
  formText,
  isComplete,
  keptRows,
  lastPreview,
  previewFacts,
  resumeMessage,
  sendOnceMore,
  runButton,
  specOfButton,
} from "./chat";

const form = {
  id: "act-dates",
  fields: [
    { kind: "date_range", key: "date_range", required: true },
    { kind: "format", key: "format", required: true, default: "XLSX" },
    { kind: "recipients", key: "recipients", required: true },
  ],
};

test("a form is sent with its defaults and the user as the recipient", () => {
  const values = { date_range: { from: "2026-01-01", to: "2026-01-02" } };
  expect(formReply(form, values, "u-1")).toEqual({
    actionId: "act-dates",
    values: { date_range: { from: "2026-01-01", to: "2026-01-02" }, format: "XLSX", recipients: ["u-1"] },
  });
});

test("a form is shown in words, without the recipients", () => {
  const values = { date_range: { from: "2026-01-01", to: "2026-01-02" }, recipients: ["u-1"] };
  const named = { fields: form.fields.map((field) => ({ ...field, labelCode: field.key })) };
  expect(formText(named, values, (code) => code)).toBe("date_range: 2026-01-01 → 2026-01-02, format: XLSX");
});

test("a new session gets the words of a choice and the last report", () => {
  const spec = { templateCode: "COVERAGE" };
  const lines = [{ preview: { spec } }, { text: "Which cycle?" }];
  expect(resumeMessage({ reply: { actionId: "a", optionCodes: ["1"] } }, "Cycle 1", lines)).toEqual({ text: "Cycle 1", spec });
  expect(resumeMessage({ text: "hello" }, "hello", [])).toEqual({ text: "hello" });
  expect(resumeMessage({ text: "go", spec: { templateCode: "STOCK" } }, "go", lines).spec.templateCode).toBe("STOCK");
});

test("a form waits for a date range that runs forwards", () => {
  expect(isComplete(form, {})).toBe(false);
  expect(isComplete(form, { date_range: { from: "2026-01-02", to: "2026-01-01" } })).toBe(false);
  expect(isComplete(form, { date_range: { from: "2026-01-01", to: "2026-01-02" } })).toBe(true);
});

test("a button's report is named by its reference", () => {
  const context = { tenantId: "demo", contextId: "c", other: "not sent" };
  const spec = specOfButton({ ref: "r-1" }, { preview: { spec: { format: "CSV" } } }, context, "en_IN");
  expect(spec).toEqual({ tenantId: "demo", contextId: "c", specRef: "r-1", format: "CSV", locale: "en_IN" });
});

test("the file type picked for a button goes with its report", () => {
  const spec = specOfButton({ ref: "r-1" }, { preview: { spec: { format: "XLSX" } } }, { tenantId: "demo", contextId: "c" }, "en_IN", "PDF");
  expect(spec.format).toBe("PDF");
});

test("a create button only opens the check of its choices, also when it names file types", () => {
  const steps = { onAsk: vi.fn(), onSave: vi.fn(), onOpenReport: vi.fn(), onGenerate: vi.fn() };
  const spec = { specRef: "r-1" };
  runButton({ action: "GENERATE_REPORT", ref: "r-1", formats: ["XLSX", "PDF"] }, spec, steps);
  expect(steps.onAsk).toHaveBeenCalledWith(spec);
  [steps.onSave, steps.onOpenReport, steps.onGenerate].forEach((step) => expect(step).not.toHaveBeenCalled());
});

test("a file type counts as chosen once no button asks for it", () => {
  const preview = { spec: { format: "XLSX" } };
  expect(chosenFormat({ preview, actions: [{ kind: "button", formats: ["XLSX", "CSV"] }] })).toBeUndefined();
  expect(chosenFormat({ preview, actions: [{ kind: "button", formats: [] }] })).toBe("xlsx");
  expect(chosenFormat({ preview })).toBe("xlsx");
});

test("the last report stays on show after a reply without one", () => {
  const report = { id: "2", preview: { spec: { templateCode: "COVERAGE" } } };
  expect(lastPreview([{ id: "1" }, report, { id: "3", text: "It means..." }, { id: "4", preview: { spec: {} } }])).toBe(report);
  expect(lastPreview([])).toBeUndefined();
});

test("three options are buttons, four are a drop-down", () => {
  expect(asDropdown(["a", "b", "c"])).toBe(false);
  expect(asDropdown(["a", "b", "c", "d"])).toBe(true);
});

describe("previewFacts", () => {
  const t = (key) => (key === "IN_KA_018" ? "North District" : key);
  const preview = {
    columns: [{ code: "boundary", repeatValue: "DISTRICT" }, { code: "boundary", repeatValue: "VILLAGE" }, { code: "cycle" }],
    spec: { boundaryCodes: ["IN_KA_018"], filters: { date_range: { from: "2025-02-12", to: "2025-02-16" } } },
  };

  it("names each column once, and the area and dates covered", () => {
    const facts = previewFacts(preview, [], t);
    expect(facts.columns.map(({ code }) => code)).toEqual(["boundary", "cycle"]);
    expect(facts.areas).toEqual(["North District"]);
    expect(facts.dates).toBe("2025-02-12 → 2025-02-16");
  });

  it("leaves the area out rather than showing an identifier", () => {
    expect(previewFacts({ ...preview, spec: { boundaryCodes: ["IN_KA_999"] } }, [], t).areas).toBeNull();
  });
});

test("sample rows agree with the row filter", () => {
  const rows = [{ pct: "60" }, { pct: "82.5" }];
  const preview = { spec: { sheets: [{ rowFilter: { column: "pct", op: "LT", value: 80 } }] } };
  expect(keptRows(preview, rows)).toEqual([{ pct: "60" }]);
  expect(keptRows({ spec: {} }, rows)).toEqual(rows);
});

describe("sendOnceMore", () => {
  const lost = Object.assign(new Error("lost"), { code: "UNREACHABLE" });

  it("sends again once when the answer was lost and returns the saved answer", async () => {
    const send = vi.fn().mockRejectedValueOnce(lost).mockResolvedValueOnce({ message: "saved" });
    await expect(sendOnceMore(send)).resolves.toEqual({ message: "saved" });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("gives up after the second loss", async () => {
    const send = vi.fn().mockRejectedValue(lost);
    await expect(sendOnceMore(send)).rejects.toBe(lost);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("does not send again when the service answered with an error", async () => {
    const closed = Object.assign(new Error("closed"), { code: "SESSION_CLOSED" });
    const send = vi.fn().mockRejectedValue(closed);
    await expect(sendOnceMore(send)).rejects.toBe(closed);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
