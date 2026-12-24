import { useCallback, useState } from "react";

/** Whether desktop messages are allowed: "default" means not asked yet. `ask` must follow a click. */
const useDesktopPermission = () => {
  const [permission, setPermission] = useState(() => window.Notification?.permission || "denied");
  const ask = useCallback(async () => setPermission(await window.Notification.requestPermission()), []);
  return { permission, ask };
};

export default useDesktopPermission;
