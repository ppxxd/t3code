import React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./styles.css";
import { App, applyInitialTheme } from "./App";
import { awpStore } from "./store";

applyInitialTheme();
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
if (!awpStore.getState().snapshot) void awpStore.getState().refresh();
