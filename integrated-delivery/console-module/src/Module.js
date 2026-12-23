import React from "react";
import App from "./pages";
import { addMenuEntries } from "./menu";

/* The console shell routes a module only when its code is enabled both in the build and for the tenant.
   The tenant already enables the code "Project", which the console build does not otherwise use, so the
   screens are registered under that name and appear at /console/employee/project/integrated-delivery/... */
export const ProjectModule = ({ userType }) => (userType === "employee" ? <App /> : null);

export const initIntegratedDeliveryComponents = () => {
  window.Digit.ComponentRegistryService.setComponent("ProjectModule", ProjectModule);
  addMenuEntries();
};
