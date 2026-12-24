import { useRef, useState } from "react";
import { RA } from "../../configs/reportAssistant/keys";
import { resumeMessage } from "../../services/reportAssistant/chat";

const newKey = () => `ui-chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** One chat with the service for one campaign. It outlives the chat window, so closing keeps the thread. */
const useChat = (client, { tenantId, contextId }, locale) => {
  const [lines, setLines] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // The preview the user closed: it does not open again by itself.
  const [restarted, setRestarted] = useState(false);
  const [closedPreview, setClosedPreview] = useState("");
  const session = useRef(null);

  /** Opens the session once; a failure leaves it to be tried again. */
  const open = () => {
    if (!session.current) {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      session.current = client
        .openChat(tenantId, contextId, locale, timezone, newKey())
        .then((answer) => {
          setSuggestions(answer.suggestedQuestions || []);
          return answer.session.id;
        })
        .catch((failure) => {
          session.current = null;
          setError(failure);
          return "";
        });
    }
    return session.current;
  };

  /** Leaves the thread behind and starts an empty one. */
  const restart = () => {
    session.current = null;
    setLines([]);
    setError(null);
    setClosedPreview("");
    setRestarted(true);
    open();
  };

  /** Sends to the open session. A session closed after a break is replaced once, carrying on from the last report. */
  const deliver = async (message, shown, resumed) => {
    const id = await open();
    if (!id) return;
    try {
      const { message: answer } = await client.say(tenantId, id, message, newKey());
      setLines((all) => [...all, answer]);
    } catch (failure) {
      if (failure.code !== "SESSION_CLOSED" || resumed) {
        setError(failure);
        return;
      }
      session.current = null;
      setLines((all) => [...all, { id: newKey(), role: "note", text: RA.CHAT_CLOSED }]);
      await deliver(resumeMessage(message, shown, lines), shown, true);
    }
  };

  /** `shown` is what the thread says the user did. */
  const send = async (message, shown) => {
    setBusy(true);
    setError(null);
    setLines((all) => [...all, { id: newKey(), role: "user", text: shown }]);
    await deliver(message, shown, false);
    setBusy(false);
  };

  const clearError = () => setError(null);

  return { lines, suggestions, busy, error, clearError, restarted, open, restart, send, closedPreview, setClosedPreview };
};

export default useChat;
