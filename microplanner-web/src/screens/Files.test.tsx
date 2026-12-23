import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { UploadedFile } from "../api/types";
import { makePlan } from "../test/fixtures";
import { Files } from "./Files";

const file: UploadedFile = {
  id: "file_1",
  original_name: "microplan_v1.csv",
  file_type: "csv",
  size_bytes: 2048,
  sha256: "0".repeat(64),
  status: "opened",
  error_message: null,
  replaces_file_id: null,
  uploaded_by: "u_test",
  created_at: "2026-12-23T10:00:00Z",
  duplicate_of_file_id: null,
  replaced_by_file_id: null,
  sheets: [
    {
      id: "sheet_1",
      sheet_name: "Sheet1",
      sheet_index: 0,
      total_rows: 12,
      total_columns: 8,
      status: "pending",
      ignore_reason: null,
      header_row_number: null,
      rows_kept: null,
      rows_skipped: null,
    },
  ],
};

describe("Files", () => {
  beforeEach(() => {
    vi.spyOn(api, "files").mockResolvedValue([file]);
    vi.spyOn(api, "upload").mockResolvedValue({ ...file, id: "file_2" });
  });

  it("replaces a file with a new version of it", async () => {
    const onChange = vi.fn().mockResolvedValue(undefined);
    render(<Files plan={makePlan({ status: "draft" })} onChange={onChange} />);
    expect(await screen.findByText("microplan_v1.csv")).toBeInTheDocument();

    const v2 = new File(["synthetic"], "microplan_v2.csv", { type: "text/csv" });
    await userEvent.upload(screen.getByLabelText("New version of microplan_v1.csv"), v2);
    expect(api.upload).toHaveBeenCalledWith("mp_test", v2, "file_1");
    expect(onChange).toHaveBeenCalled();
  });

  it("offers the rows before the file is read", async () => {
    render(<Files plan={makePlan({ status: "draft" })} onChange={vi.fn()} />);
    expect(await screen.findByRole("button", { name: "See rows" })).toBeInTheDocument();
  });
});
