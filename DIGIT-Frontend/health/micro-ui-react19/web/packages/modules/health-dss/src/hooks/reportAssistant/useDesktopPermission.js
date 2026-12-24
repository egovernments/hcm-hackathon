import { useSyncExternalStore } from "react";

const CHANGED = "HCM_RA_DESKTOP_PERMISSION";
const current = () => window.Notification?.permission || "denied";
const listen = (onChange) => {
  window.addEventListener(CHANGED, onChange);
  return () => window.removeEventListener(CHANGED, onChange);
};
const ask = async () => {
  await window.Notification.requestPermission();
  window.dispatchEvent(new Event(CHANGED));
};

/** Whether desktop messages are allowed, the same for every part of the page: "default" means not asked yet. `ask` must follow a click. */
const useDesktopPermission = () => ({ permission: useSyncExternalStore(listen, current), ask });

export default useDesktopPermission;
