import { useCallback, useRef, useState } from "react";
import { previewReport, runReport, sendChat } from "../api/client";
import { move } from "../utils/columns";

/**
 * The conversation: its messages and the actions that add to or change them.
 *
 * A message is `{ id, kind, ... }` with kind `user`, `text`, `question`, `error`, `preview` or `report`.
 * `busy` is null, or what is being waited for: `{ type: "chat" | "preview" | "report", id?, rows? }`.
 * Only one request runs at a time.
 */
const useChat = (scope) => {
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(null);
  const sessionId = useRef(null);
  const currentSpec = useRef(null); // the report being talked about; sent with each chat turn
  const lastId = useRef(0);
  const running = useRef(false);

  const add = useCallback((message) => {
    lastId.current += 1;
    const id = lastId.current;
    setMessages((all) => [...all, { ...message, id }]);
  }, []);

  const update = useCallback((id, change) => {
    setMessages((all) => all.map((message) => (message.id === id ? { ...message, ...change(message) } : message)));
  }, []);

  /** Run one request at a time, and show any failure in the conversation. */
  const exclusive = useCallback(
    async (waitingFor, work) => {
      if (running.current) return;
      running.current = true;
      setBusy(waitingFor);
      try {
        await work();
      } catch (failure) {
        add({ kind: "error", text: failure.message });
      } finally {
        running.current = false;
        setBusy(null);
      }
    },
    [add],
  );

  const showPreview = useCallback(
    (preview) => {
      currentSpec.current = preview.spec;
      add({ kind: "preview", preview });
    },
    [add],
  );

  const send = (text) => {
    if (running.current) return;
    add({ kind: "user", text });
    exclusive({ type: "chat" }, async () => {
      const reply = await sendChat(scope, { message: text, sessionId: sessionId.current, spec: currentSpec.current });
      sessionId.current = reply.session_id;
      if (reply.type === "preview") showPreview(reply);
      else if (reply.type === "refusal") add({ kind: "text", text: reply.reason });
      else add({ kind: "question", text: reply.question, options: reply.options });
    });
  };

  /** Build a preview from a spec, without the chat. */
  const startPreview = (spec) => exclusive({ type: "chat" }, async () => showPreview(await previewReport(scope, spec)));

  /** Tick or untick columns in a preview; the same card is updated. */
  const changePreviewColumns = (id, spec, columns) =>
    exclusive({ type: "preview", id }, async () => {
      const preview = await previewReport(scope, { ...spec, columns });
      currentSpec.current = preview.spec;
      update(id, () => ({ preview }));
    });

  const generate = (spec, rows) =>
    exclusive({ type: "report", rows }, async () => {
      const report = await runReport(scope, spec);
      currentSpec.current = report.spec;
      add({ kind: "report", report });
    });

  /** Run a report again with other columns, in the same card. */
  const updateReport = (id, spec, columns) =>
    exclusive({ type: "report", id }, async () => {
      const report = await runReport(scope, { ...spec, columns });
      currentSpec.current = report.spec;
      update(id, () => ({ report }));
    });

  /** Rearrange the columns of a preview or report. The order applies to chat and download too. */
  const reorder = (id, from, to) => {
    const message = messages.find((item) => item.id === id);
    const field = message.kind === "report" ? "report" : "preview";
    const data = message[field];
    const spec = { ...data.spec, columns: move(data.spec.columns, from, to) };
    currentSpec.current = spec;
    const columns = data.columns && { columns: move(data.columns, from, to) };
    update(id, () => ({ [field]: { ...data, ...columns, spec } }));
  };

  const reset = useCallback(() => {
    sessionId.current = null;
    currentSpec.current = null;
    setMessages([]);
  }, []);

  return { messages, busy, send, startPreview, changePreviewColumns, generate, updateReport, reorder, reset };
};

export default useChat;
