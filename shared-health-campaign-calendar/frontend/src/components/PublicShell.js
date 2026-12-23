import { Outlet } from "react-router-dom";
import { usePageTracking } from "../telemetry";
import Assistant from "./Assistant";
import ConsentBanner from "./ConsentBanner";
import { useRememberPreviousPage } from "./previousPage";

/** Frame for every page: page-view tracking, the page the visitor came from, Kalenda (the chat) and the analytics consent banner. */
const PublicShell = () => {
  usePageTracking();
  useRememberPreviousPage();
  return (
    <>
      <Outlet />
      <Assistant />
      <ConsentBanner />
    </>
  );
};

export default PublicShell;
