import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { installElkWorker } from "./elkSetup.js";
import { installCssVars } from "./cssVars.js";
import { loadTheme } from "./theme.js";
import "./styles.css";

// 크롬 토큰 → CSS 변수. `styles.css` 의 :hover·:focus-visible 이 인라인 스타일과 같은 값을 쓰게 한다.
installCssVars(loadTheme());

// ELK 를 Web Worker 로 오프메인 실행(R38) — 렌더 전에 주입.
installElkWorker();

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Could not find the #root element");

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
