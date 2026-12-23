import { useEffect, useRef } from "react";
import PropTypes from "prop-types";
import PreviewCard from "./PreviewCard";
import Progress from "./Progress";
import ReportCard from "./ReportCard";
import TypingDots from "./TypingDots";
import { AlertCard, Button } from "../ui";

/** The progress bar's words. A report being updated does not have a row estimate. */
const progressLabel = ({ rows }) => (rows === undefined ? "Updating the report…" : `Generating up to ${rows.toLocaleString()} rows…`);

/** The conversation, oldest first. Each new message is scrolled into view from its top. */
const ChatThread = ({ chat, datasets, scope }) => {
  const { messages, busy } = chat;
  const newest = useRef(null);
  const waiting = busy?.type;

  useEffect(() => {
    newest.current?.lastElementChild?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [messages.length, waiting]);

  const render = (message) => {
    const updating = busy?.id === message.id;
    switch (message.kind) {
      case "user":
        return <div className="message user">{message.text}</div>;
      case "question":
        return (
          <div className="message assistant">
            <p>{message.text}</p>
            <div className="actions">
              {message.options.map((option) => (
                <Button
                  key={option}
                  label={option}
                  variation="secondary"
                  size="medium"
                  isDisabled={Boolean(busy)}
                  onClick={() => chat.send(option)}
                />
              ))}
            </div>
          </div>
        );
      case "error":
        return <AlertCard variant="error" label="That did not work" text={message.text} />;
      case "preview":
        return (
          <PreviewCard
            preview={message.preview}
            columns={datasets[message.preview.spec.dataset] ?? []}
            busy={Boolean(busy)}
            updating={updating}
            onColumnsChange={(keys) => chat.changePreviewColumns(message.id, message.preview.spec, keys)}
            onMove={(from, to) => chat.reorder(message.id, from, to)}
            onGenerate={() => chat.generate(message.preview.spec, message.preview.estimated_rows)}
          />
        );
      case "report":
        return (
          <ReportCard
            report={message.report}
            columns={datasets[message.report.spec.dataset] ?? []}
            scope={scope}
            busy={Boolean(busy)}
            updating={updating}
            onColumnsChange={(keys) => chat.updateReport(message.id, message.report.spec, keys)}
            onMove={(from, to) => chat.reorder(message.id, from, to)}
          />
        );
      default:
        return <div className="message assistant">{message.text}</div>;
    }
  };

  return (
    <div className="thread" aria-live="polite" ref={newest}>
      {messages.map((message) => (
        <div key={message.id} className="thread-item">
          {render(message)}
        </div>
      ))}
      {waiting === "chat" && (
        <div className="thread-item">
          <TypingDots />
        </div>
      )}
      {waiting === "report" && (
        <div className="thread-item">
          <Progress label={progressLabel(busy)} />
        </div>
      )}
    </div>
  );
};

ChatThread.propTypes = {
  chat: PropTypes.shape({
    messages: PropTypes.arrayOf(PropTypes.shape({ id: PropTypes.number.isRequired, kind: PropTypes.string.isRequired })).isRequired,
    busy: PropTypes.shape({ type: PropTypes.string.isRequired, id: PropTypes.number, rows: PropTypes.number }),
    send: PropTypes.func.isRequired,
    changePreviewColumns: PropTypes.func.isRequired,
    generate: PropTypes.func.isRequired,
    updateReport: PropTypes.func.isRequired,
    reorder: PropTypes.func.isRequired,
  }).isRequired,
  datasets: PropTypes.object.isRequired,
  scope: PropTypes.object.isRequired,
};

export default ChatThread;
