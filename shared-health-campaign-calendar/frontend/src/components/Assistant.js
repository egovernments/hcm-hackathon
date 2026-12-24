/**
 * Kalenda, the calendar's helper: the chat of the assistant service (../assistant), shown on this page.
 * ASSISTANT_URL in globalConfigs.js says where that service is. Without it, or when the service is down,
 * no button is shown and the calendar works as before.
 * PublicShell shows it once, on every page. A page about one country names it with AssistantPlace.
 */
import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { BASENAME, getConfig } from "../config/appConfig";
import { campaignPath } from "../config/routes";

// One chat for the whole visit, so the conversation stays when the page changes.
let chat = null;
let context = null; // the country on screen
const chatOf = (address) => {
  if (!chat) {
    const script = document.createElement("script");
    script.type = "module";
    script.src = `${address}/campaign-assistant.js`;
    document.head.append(script);
    chat = document.createElement("campaign-assistant");
    chat.setAttribute("name", "Kalenda");
    chat.setAttribute("shows", "campaigns");
    chat.context = context;
  }
  return chat;
};

/** Tells Kalenda the name of the country on screen, so that "here" means that country. Null for every country. */
export const AssistantPlace = ({ place = null }) => {
  useEffect(() => {
    const tell = (name) => {
      context = name ? { place: name } : null;
      if (chat) chat.context = context;
    };
    tell(place);
    return () => tell(null);
  }, [place]);
  return null;
};

const Assistant = () => {
  const box = useRef(null);
  const navigate = useNavigate();
  const address = (getConfig("ASSISTANT_URL") || "").replace(/\/$/, "");

  useEffect(() => {
    if (!address) return undefined;
    const node = chatOf(address);
    box.current.append(node);
    return () => node.remove();
  }, [address]);

  useEffect(() => {
    if (!address) return undefined;
    const node = chatOf(address);
    const open = (e) => navigate(campaignPath(e.detail.id));
    node.addEventListener("campaign-assistant:open", open);
    return () => node.removeEventListener("campaign-assistant:open", open);
  }, [address, navigate]);

  // A link in the chat to a page of this site opens here: a new tab would ask a signed-in partner to sign in again.
  useEffect(() => {
    if (!address) return undefined;
    const node = chatOf(address);
    const go = (e) => {
      const { origin, pathname, search, hash } = new URL(e.detail.url, window.location.href);
      if (origin !== window.location.origin || !`${pathname}/`.startsWith(`${BASENAME}/`)) return;
      e.preventDefault();
      navigate(`${pathname.slice(BASENAME.length) || "/"}${search}${hash}`);
    };
    node.addEventListener("campaign-assistant:go", go);
    return () => node.removeEventListener("campaign-assistant:go", go);
  }, [address, navigate]);

  return address ? <div ref={box} /> : null;
};

export default Assistant;
