/** Shared header: mobile menu, current-page marks, recording footer hide. */
import { mountSharedNav } from "./nav.js";

mountSharedNav();

const top = document.querySelector(".cntxt-top");
const toggle = document.getElementById("nav-toggle");
const panel = document.getElementById("nav-panel");

function setOpen(open) {
  if (!toggle || !panel) return;
  toggle.setAttribute("aria-expanded", open ? "true" : "false");
  const label = toggle.querySelector(".sr-only");
  if (label) label.textContent = open ? "Close menu" : "Open menu";
  panel.hidden = !open;
  panel.classList.toggle("is-open", open);
  document.body.classList.toggle("nav-open", open);
}

if (toggle && panel) {
  const mqDesktop = window.matchMedia("(min-width: 860px)");
  toggle.addEventListener("click", () => setOpen(panel.hidden));
  panel.addEventListener("click", (event) => {
    if (event.target instanceof HTMLAnchorElement) setOpen(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      setOpen(false);
      toggle.focus();
    }
  });
  mqDesktop.addEventListener("change", () => {
    if (mqDesktop.matches) setOpen(false);
  });
}

if (top) top.classList.add("is-revealed");

const path = location.pathname.replace(/\/index\.html$/, "/");
for (const link of document.querySelectorAll(".cntxt-top a[href], .cntxt-nav-panel a[href], .landing-nav-mobile a[href]")) {
  if (!(link instanceof HTMLAnchorElement) || link.classList.contains("cntxt-brand")) continue;
  try {
    const url = new URL(link.href, location.href);
    const hrefPath = url.pathname.replace(/\/index\.html$/, "/");
    // Exact match only. A prefix check marks Sessions current on every /sessions/* page.
    if (hrefPath === path && !link.getAttribute("aria-current")) {
      link.setAttribute("aria-current", "page");
    }
  } catch {
    /* ignore bad hrefs */
  }
}

const dock = document.querySelector(".record-dock");
if (dock) {
  const sync = () => {
    document.body.classList.toggle("is-recording-live", dock.classList.contains("is-capturing"));
  };
  sync();
  new MutationObserver(sync).observe(dock, { attributes: true, attributeFilter: ["class"] });
}
