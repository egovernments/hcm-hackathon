import { Outlet } from "react-router-dom";
import { usePageTracking } from "../telemetry";
import ConsentBanner from "./ConsentBanner";
import { useRememberPreviousPage } from "./previousPage";

/** Frame for every page: page-view tracking, the page the visitor came from, and the analytics consent banner. */
const PublicShell = () => {
  usePageTracking();
  useRememberPreviousPage();
  return (
    <>
      <Outlet />
      <ConsentBanner />
    </>
  );
};

export default PublicShell;
