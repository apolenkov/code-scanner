// Browser entry point that mounts the portable viewer app.
import "./index.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./analysis-evidence/app.js";

const rootElement = document.getElementById("root");
if (rootElement === null) {
  throw new Error("viewer root element missing");
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
