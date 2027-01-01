/** Sets current calendar year on [data-cntxt-year] (footer copyright). */
const year = String(new Date().getFullYear());
for (const el of document.querySelectorAll("[data-cntxt-year]")) {
  el.textContent = year;
}

const STORAGE_PREFIX = "cntxt_session_bearer:";

function signedIn() {
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key?.startsWith(STORAGE_PREFIX) && localStorage.getItem(key)) return true;
    }
  } catch {
    /* private mode */
  }
  return Boolean(document.querySelector(".account-menu"));
}

/** Signed-in footers follow the top nav: no Demo, Questions, or Sign in. */
function syncFooterAuth() {
  const authed = signedIn();
  for (const link of document.querySelectorAll(".cntxt-foot a")) {
    const label = (link.textContent ?? "").trim();
    if (label !== "Sign in" && label !== "Demo" && label !== "Questions") continue;
    const item = link.closest("li") ?? link;
    if (item instanceof HTMLElement) item.hidden = authed;
  }
  // A Help group that only held Questions or Sign in should not stay as an empty column.
  for (const group of document.querySelectorAll(".cntxt-foot__group")) {
    if (!(group instanceof HTMLElement)) continue;
    const links = [...group.querySelectorAll("a")];
    const anyVisible = links.some((link) => {
      const item = link.closest("li") ?? link;
      return item instanceof HTMLElement && !item.hidden;
    });
    group.hidden = links.length > 0 && !anyVisible;
  }
}

syncFooterAuth();
window.addEventListener("cntxt-auth-changed", syncFooterAuth);

import { initCntxtAgent } from "./agent/cntxt-agent.js";
import "./shell.js";

try {
  initCntxtAgent();
} catch {
  /* agent bootstrap must not block page flows */
}
