import { useRef, useState } from "react";
import { RA } from "../../configs/reportAssistant/keys";
import { resumeMessage } from "../../services/reportAssistant/chat";
import { loadOpening } from "../../services/reportAssistant/opening";

const newKey = () => `ui-chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** One chat with the service for one campaign. It outlives the chat window, so closing keeps the thread. */
const useChat = (client, { tenantId, contextId }, locale) => {
  const [lines, setLines] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  // What the service noticed, which of it the user has gone past, and the words the first question was asked under.
  const [opening, setOpening] = useState(null);
  const [passed, setPassed] = useState([]);
  const [told, setTold] = useState("");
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
      const opened = client
        .openChat(tenantId, contextId, locale, timezone, newKey())
        .then((answer) => {
          setSuggestions(answer.suggestedQuestions || []);
          loadOpening(client, { tenantId, contextId, locale }, answer.insights).then((found) => session.current === opened && setOpening(found));
          return answer.session.id;
        })
        .catch((failure) => {
          session.current = null;
          setError(failure);
          return "";
        });
      session.current = opened;
    }
    return session.current;
  };

  /** Leaves the thread behind and starts an empty one. */
  const restart = () => {
    session.current = null;
    setLines([]);
    setOpening(null);
    setPassed([]);
    setTold("");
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

  /** `shown` is what the thread says the user did, `under` what the chat had told until then. */
  const send = async (message, shown, under) => {
    if (under) setTold(under);
    setBusy(true);
    setError(null);
    setLines((all) => [...all, { id: newKey(), role: "user", text: shown, asked: message.text }]);
    await deliver(message, shown, false);
    setBusy(false);
  };

  const clearError = () => setError(null);

  const pass = (key) => setPassed((all) => [...all, key]);

  return {
    lines,
    suggestions,
    opening,
    passed,
    pass,
    told,
    busy,
    error,
    clearError,
    restarted,
    open,
    restart,
    send,
    closedPreview,
    setClosedPreview,
  };
};

export default useChat;
