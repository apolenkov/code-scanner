import "./index.css";

import { createRoot } from "react-dom/client";

import { App } from "./app.js";

const rootElement = document.getElementById("root");
if (rootElement === null) {
  throw new Error("dashboard root element is missing");
}

createRoot(rootElement).render(<App />);
