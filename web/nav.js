/** Shared top navigation for landing, recording, saved sessions, and Sessions. */

const STORAGE_PREFIX = "cntxt_session_bearer:";

function siteRoot() {
  const path = location.pathname;
  const marker = "/cntxt/";
  const idx = path.indexOf(marker);
  if (idx >= 0) return path.slice(0, idx + marker.length);
  if (path.endsWith("/cntxt") || path.endsWith("/cntxt/")) {
    return path.endsWith("/") ? path : `${path}/`;
  }
  const parts = path.split("/").filter(Boolean);
  if (parts.includes("sessions") || parts.includes("app") || parts.includes("faq")) {
    const cut = Math.max(parts.lastIndexOf("sessions"), parts.lastIndexOf("app"), parts.lastIndexOf("faq"));
    const keep = parts.slice(0, cut);
    return `/${keep.join("/")}${keep.length ? "/" : ""}`;
  }
  return path.endsWith("/") ? path : path.replace(/[^/]+$/, "");
}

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

function currentId(root) {
  const path = location.pathname.replace(/\/index\.html$/, "/");
  if (path.includes("/app/settings")) return "settings";
  if (path.includes("/app/knowledge")) return "knowledge";
  if (path.includes("/app/sessions.html") || path.includes("/app/session.html")) return "sessions";
  if (path.includes("/sessions/record")) return "record";
  if (path.includes("/1992-debate")) return "demo";
  if (path.includes("/help/faq") || path.includes("/faq")) return "questions";
  if (path.endsWith("/sessions/") || path.endsWith("/sessions")) return "sessions";
  if (path === root || path === `${root}index.html`) return "home";
  return "";
}

function items(root, authed) {
  const list = [{ id: "sessions", href: `${root}sessions/`, label: "Sessions" }];
  // Signed-in work stays on Sessions and Record. Demo and Questions stay on the public pages.
  if (!authed) {
    list.push({ id: "demo", href: `${root}sessions/1992-debate/`, label: "Demo" });
    list.push({ id: "questions", href: `${root}sessions/help/faq.html`, label: "Questions" });
  }
  return list;
}

function markCurrent(anchor, id, current) {
  if (id === current) anchor.setAttribute("aria-current", "page");
  else anchor.removeAttribute("aria-current");
}

function fillDesktop(nav, list, current) {
  const ul = nav.querySelector(".cntxt-top__nav") ?? nav;
  ul.replaceChildren();
  for (const item of list) {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.className = "cntxt-link";
    a.href = item.href;
    a.textContent = item.label;
    markCurrent(a, item.id, current);
    li.append(a);
    ul.append(li);
  }
}

const RECORD_MARK =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="5"></circle></svg>';

function setRecordLabel(anchor, current) {
  anchor.classList.add("cntxt-link--cta");
  anchor.innerHTML = `${RECORD_MARK}<span>Record</span>`;
  markCurrent(anchor, "record", current);
}

function fillMobile(nav, list, current, recordHref, root, authed) {
  nav.replaceChildren();
  for (const item of list) {
    const a = document.createElement("a");
    a.href = item.href;
    a.textContent = item.label;
    markCurrent(a, item.id, current);
    nav.append(a);
  }
  if (!authed) {
    const signIn = document.createElement("a");
    signIn.href = `${root}app/`;
    signIn.textContent = "Sign in";
    nav.append(signIn);
  }
  const record = document.createElement("a");
  record.href = recordHref;
  setRecordLabel(record, current);
  nav.append(record);
}

function placeRecordCta(end, cta) {
  const chip = end.querySelector("#account-chip, .account-chip, .account-menu");
  const signIn = end.querySelector("[data-hide-when-signed-in]");
  const toggle = end.querySelector(".nav-toggle");
  const before = chip ?? signIn ?? toggle;
  if (before) end.insertBefore(cta, before);
  else end.append(cta);
}

function ensureRecordCta(end, recordHref, current) {
  let cta = end.querySelector("[data-cntxt-record]");
  if (!cta) {
    cta = document.createElement("a");
    cta.setAttribute("data-cntxt-record", "");
  }
  placeRecordCta(end, cta);
  cta.className = "cntxt-link cntxt-link--cta";
  cta.href = recordHref;
  setRecordLabel(cta, current);
}

export function mountSharedNav() {
  const header = document.querySelector(".cntxt-top");
  if (!header) return;
  const root = siteRoot();
  const authed = signedIn();
  const current = currentId(root);
  const list = items(root, authed);
  const recordHref = `${root}sessions/record/`;

  const desktop = header.querySelector(".cntxt-top__desktop");
  if (desktop) fillDesktop(desktop, list, current);

  const mobile = header.querySelector(".cntxt-nav-mobile, .landing-nav-mobile");
  if (mobile) fillMobile(mobile, list, current, recordHref, root, authed);

  const end = header.querySelector(".cntxt-top__end");
  if (end) {
    end.querySelectorAll("a.cntxt-link--cta, a.cntxt-link[href*='record']").forEach((el) => {
      if (el.getAttribute("data-cntxt-record") == null && /record|Start live session/i.test(el.textContent ?? "")) {
        el.remove();
      }
    });
    // The record page already has Record in the bottom tray. Other pages keep the header link that starts a session.
    if (current === "record") {
      end.querySelector("[data-cntxt-record]")?.remove();
    } else if (header.querySelector(".cntxt-top__desktop, .cntxt-nav-mobile, .landing-nav-mobile, [data-cntxt-record]")) {
      ensureRecordCta(end, recordHref, current);
    }
  }
}

mountSharedNav();
window.addEventListener("cntxt-auth-changed", () => mountSharedNav());
