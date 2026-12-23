import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as client from "../api/client";
import useChat from "./useChat";

vi.mock("../api/client");

const preview = { spec: { columns: ["a", "b"] }, sample_rows: [], logic: [] };

afterEach(() => vi.resetAllMocks());

describe("useChat", () => {
  it("adds the question and the server's clarification", async () => {
    client.sendChat.mockResolvedValue({ type: "question", session_id: "s1", question: "Which cycle?", options: ["1"] });
    const { result } = renderHook(() => useChat({}));
    await act(async () => result.current.send("coverage"));
    expect(result.current.messages.map((message) => message.kind)).toEqual(["user", "question"]);
    expect(result.current.busy).toBeNull();
  });

  it("shows a failure in the conversation", async () => {
    client.sendChat.mockRejectedValue(new Error("Server down"));
    const { result } = renderHook(() => useChat({}));
    await act(async () => result.current.send("coverage"));
    expect(result.current.messages.at(-1)).toMatchObject({ kind: "error", text: "Server down" });
  });

  it("updates a preview in place and keeps the new column order", async () => {
    client.previewReport.mockResolvedValue(preview);
    const { result } = renderHook(() => useChat({}));
    await act(async () => result.current.startPreview({}));
    const { id } = result.current.messages[0];
    act(() => result.current.reorder(id, 0, 1));
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0].preview.spec.columns).toEqual(["b", "a"]);
  });
});
