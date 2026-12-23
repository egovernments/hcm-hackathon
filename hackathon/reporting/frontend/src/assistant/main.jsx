// Order matters: the DIGIT globals, then its styles, then ours on top.
import "../setup/digit";
import "@egovernments/digit-ui-components-css/dist/index.css";
import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "@fontsource/roboto/700.css";
import "@fontsource/roboto-condensed/700.css";
import "./assistant.css";

import { StrictMode } from "react";
import i18n from "i18next";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import AssistantApp from "./AssistantApp";

// DIGIT components look these up; without them the raw keys would show.
i18n.addResourceBundle("en", "translation", { CS_COMMON_ROWS_PER_PAGE: "Rows per page", CS_COMMON_SELECT_OPTION: "Select an option" });

createRoot(document.getElementById("root")).render(
  <StrictMode>
    {/* The DIGIT breadcrumb renders router links. */}
    <MemoryRouter>
      <AssistantApp />
    </MemoryRouter>
  </StrictMode>,
);
