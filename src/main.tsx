import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { initAppUpdates } from "./io/appUpdate";
import "./styles.css";

// New versions download in the background and apply when it's safe (see appUpdate).
initAppUpdates();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
