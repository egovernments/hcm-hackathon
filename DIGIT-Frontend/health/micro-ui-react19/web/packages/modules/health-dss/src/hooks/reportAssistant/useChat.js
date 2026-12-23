import { useRef, useState } from "react";

const newKey = () => `ui-chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** One chat with the service for one campaign. It outlives the chat window, so closing keeps the thread. */
const useChat = (client, { tenantId, contextId }, locale) => {
  const [lines, setLines] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // The preview the user closed: it does not open again by itself.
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

  /** `shown` is what the thread says the user did. */
  const send = async (message, shown) => {
    setBusy(true);
    setError(null);
    setLines((all) => [...all, { id: newKey(), role: "user", text: shown }]);
    const id = await open();
    if (id) {
      try {
        const { message: answer } = await client.say(tenantId, id, message, newKey());
        setLines((all) => [...all, answer]);
      } catch (failure) {
        setError(failure);
      }
    }
    setBusy(false);
  };

  return { lines, suggestions, busy, error, open, send, closedPreview, setClosedPreview };
};

export default useChat;
