import { Outlet } from "react-router-dom";
import { usePageTracking } from "../telemetry";
import ConsentBanner from "./ConsentBanner";

/** Frame for every page: page-view tracking and the analytics consent banner. */
const PublicShell = () => {
  usePageTracking();
  return (
    <>
      <Outlet />
      <ConsentBanner />
    </>
  );
};

export default PublicShell;
