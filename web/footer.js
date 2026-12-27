/** Sets current calendar year on [data-cntxt-year] (footer copyright). */
const year = String(new Date().getFullYear());
for (const el of document.querySelectorAll("[data-cntxt-year]")) {
  el.textContent = year;
}

import { initCntxtAgent } from "./agent/cntxt-agent.js";
import "./shell.js";

try {
  initCntxtAgent();
} catch {
  /* agent bootstrap must not block page flows */
}
