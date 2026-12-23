// Order matters: the DIGIT globals, then its styles, then ours on top.
import "./setup/digit";
import "@egovernments/digit-ui-components-css/dist/index.css";
import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "@fontsource/roboto/700.css";
import "@fontsource/roboto-condensed/700.css";
import "./styles/theme.css";
import "./styles/app.css";
import "./styles/animations.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
