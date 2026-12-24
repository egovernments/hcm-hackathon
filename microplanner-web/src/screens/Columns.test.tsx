import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { ColumnMapping, Mapping, ValueMapping } from "../api/types";
import { makePlan } from "../test/fixtures";
import { Columns, leftOutWords } from "./Columns";

function makeValue(over: Partial<ValueMapping>): ValueMapping {
  return {
    id: "value_1",
    field: "transport_type",
    raw_value: "moto",
    code: "motorbike",
    ai_code: "motorbike",
    ai_confidence: 95,
    rule_code: null,
    rule_score: null,
    method: "ai",
    is_confirmed: false,
    confirmed_by: null,
    confirmed_at: null,
    row_count: 4,
    ...over,
  };
}

const moto = makeValue({});
const other = makeValue({ id: "value_2", raw_value: "other", code: null, ai_code: null });

function makeMapping(values: ValueMapping[]): Mapping {
  return {
    ready: false,
    sheets: [
      {
        id: "sheet_1",
        uploaded_file_id: "file_1",
        sheet_name: "Microplan",
        sheet_index: 0,
        total_rows: 12,
        total_columns: 8,
        status: "ignored",
        ignore_reason: null,
        header_row_number: 1,
        rows_kept: null,
        rows_skipped: null,
        columns: [],
        missing_required: [],
        competing_columns: {},
        open_points: [],
      },
    ],
    values,
    fields: [{ field: "transport_type", description: "", type: "enum", codes: ["motorbike", "pickup"] }],
  };
}

function makeColumn(over: Partial<ColumnMapping>): ColumnMapping {
  return {
    column_letter: "E",
    header_text: "Net store",
    field: "not_needed",
    extra_label: null,
    ai_field: null,
    ai_confidence: null,
    ai_reason: null,
    rule_field: null,
    rule_score: null,
    method: "rule",
    is_confirmed: true,
    confirmed_by: null,
    confirmed_at: null,
    ...over,
  };
}

function withColumn(over: Partial<ColumnMapping> = {}): Mapping {
  const mapping = makeMapping([]);
  mapping.sheets = [{ ...mapping.sheets[0]!, status: "pending", columns: [makeColumn(over)] }];
  return mapping;
}

const rowOf = (word: string) => within(screen.getByText(new RegExp(`“${word}”`)).closest("tr")!);

describe("Words in your files", () => {
  beforeEach(() => {
    vi.spyOn(api, "files").mockResolvedValue([]);
    vi.spyOn(api, "mapping").mockResolvedValue(makeMapping([moto, other]));
    vi.spyOn(api, "setValue").mockResolvedValue(makeMapping([{ ...moto, is_confirmed: true }, other]));
  });

  it("confirms the suggested code without changing it", async () => {
    render(<Columns plan={makePlan()} onChange={vi.fn().mockResolvedValue(undefined)} />);
    await screen.findByText("Words in your files");

    await userEvent.click(rowOf("moto").getByRole("button", { name: "Looks right" }));
    expect(api.setValue).toHaveBeenCalledWith("mp_test", "value_1", "motorbike");
    expect(await rowOf("moto").findByLabelText("confirmed")).toBeInTheDocument();
    expect(rowOf("moto").queryByRole("button")).not.toBeInTheDocument();
  });

  it("confirms that no code fits", async () => {
    render(<Columns plan={makePlan()} onChange={vi.fn().mockResolvedValue(undefined)} />);
    await screen.findByText("Words in your files");

    await userEvent.click(rowOf("other").getByRole("button", { name: "Looks right" }));
    expect(api.setValue).toHaveBeenCalledWith("mp_test", "value_2", null);
  });
});

describe("A column the plan has no use for", () => {
  const kept = { field: "extra_info", extra_label: "Storage" };
  const show = async (mapping: Mapping) => {
    vi.spyOn(api, "files").mockResolvedValue([]);
    vi.spyOn(api, "mapping").mockResolvedValue(mapping);
    vi.spyOn(api, "setColumn").mockResolvedValue(withColumn(kept));
    render(<Columns plan={makePlan()} onChange={vi.fn().mockResolvedValue(undefined)} />);
    return await screen.findByLabelText("Meaning of Net store");
  };

  it("is kept under the name the user gives it", async () => {
    await userEvent.selectOptions(await show(withColumn()), "Keep as extra information");
    expect(api.setColumn).not.toHaveBeenCalled(); // first the name
    const name = screen.getByLabelText("Name in the plan");
    expect(name).toHaveValue("Net store");
    await userEvent.clear(name);
    expect(screen.getByRole("button", { name: "Keep it" })).toBeDisabled();
    await userEvent.type(name, " Storage ");
    await userEvent.click(screen.getByRole("button", { name: "Keep it" }));

    expect(api.setColumn).toHaveBeenCalledWith("mp_test", "sheet_1", "E", "extra_info", "Storage");
    expect(await screen.findByText(/Kept as “Storage”/)).toBeInTheDocument();
  });

  it("stays as it was after Cancel", async () => {
    const meaning = await show(withColumn());
    await userEvent.selectOptions(meaning, "Keep as extra information");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(meaning).toHaveValue("not_needed");
    expect(api.setColumn).not.toHaveBeenCalled();
  });

  it("can get another name later", async () => {
    await show(withColumn(kept));
    await userEvent.click(screen.getByRole("button", { name: "Change the name" }));
    expect(screen.getByLabelText("Name in the plan")).toHaveValue("Storage");
  });
});

describe("a sheet that is left out", () => {
  it("says why in the words of this screen, and what to do", () => {
    expect(leftOutWords("No column for settlement and population")).toBe(
      "we found no column for the villages and their people. If they are here under another name, use this sheet and choose the columns.",
    );
    expect(leftOutWords("Not part of the plan")).toBe("Not part of the plan");
  });
});
