import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { installElkWorker } from "./elkSetup.js";
import { installCssVars } from "./cssVars.js";
import { loadTheme } from "./theme.js";
import "./styles.css";

// Chrome tokens → CSS variables. Makes :hover and :focus-visible in `styles.css` use the same values
// as inline styles.
installCssVars(loadTheme());

// Run ELK off the main thread in a Web Worker (R38): inject before render.
installElkWorker();

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Could not find the #root element");

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
