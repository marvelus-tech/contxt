import { apiFetch, clearStoredSessionToken } from "./app/api-client.js";
import { resolveSignInPageUrl } from "./auth-gate.js";
import { watchSessionRevocation } from "./app/api-session.js";

async function loadConfig(apiConfigPath) {
  try {
    const res = await fetch(apiConfigPath, { cache: "no-store" });
    if (!res.ok) return { apiBaseUrl: "" };
    return await res.json();
  } catch {
    return { apiBaseUrl: "" };
  }
}

function closeMenus(except) {
  for (const menu of document.querySelectorAll(".account-menu.is-open")) {
    if (menu !== except) {
      menu.classList.remove("is-open");
      menu.querySelector(".account-menu__trigger")?.setAttribute("aria-expanded", "false");
    }
  }
}

/**
 * @param {{ apiConfigPath: string; signInPath: string; rootId?: string; sessionsHref?: string }} opts
 */
export async function mountAccountChip({
  apiConfigPath,
  signInPath,
  rootId = "account-chip",
  sessionsHref,
}) {
  const root = document.getElementById(rootId);
  if (!root) return false;

  const config = await loadConfig(apiConfigPath);
  const apiBase = config.apiBaseUrl?.trim() ?? "";
  if (!apiBase) return false;

  watchSessionRevocation(apiBase, () => {
    const signIn = resolveSignInPageUrl(signInPath, location.href);
    signIn.searchParams.set("return", `${location.pathname}${location.search}`);
    location.replace(signIn.href);
  });

  const me = await apiFetch(apiBase, "/api/me").catch(() => null);
  if (!me?.authenticated) return false;

  const email = /** @type {string} */ (me.user?.email ?? "your account");
  const initial = email.trim().charAt(0).toUpperCase() || "A";
  root.replaceChildren();
  root.classList.add("account-menu");
  root.hidden = false;

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "account-menu__trigger";
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-haspopup", "menu");
  trigger.setAttribute("aria-label", `Account menu for ${email}`);

  const avatar = document.createElement("span");
  avatar.className = "account-menu__avatar";
  avatar.setAttribute("aria-hidden", "true");
  avatar.textContent = initial;

  const label = document.createElement("span");
  label.className = "account-chip__email";
  label.title = email;
  label.textContent = email;

  trigger.append(avatar, label);

  const panel = document.createElement("div");
  panel.className = "account-menu__panel";
  panel.setAttribute("role", "menu");

  const who = document.createElement("p");
  who.className = "account-menu__who";
  who.textContent = email;

  const mySessions = document.createElement("a");
  mySessions.setAttribute("role", "menuitem");
  mySessions.href = sessionsHref ?? new URL("../sessions/", resolveSignInPageUrl(signInPath, location.href)).href;
  mySessions.textContent = "Sessions";

  const settings = document.createElement("a");
  settings.setAttribute("role", "menuitem");
  settings.href = new URL("settings.html", resolveSignInPageUrl(signInPath, location.href)).href;
  settings.textContent = "Settings";

  const signOut = document.createElement("button");
  signOut.type = "button";
  signOut.className = "account-chip__signout";
  signOut.setAttribute("role", "menuitem");
  signOut.textContent = "Sign out";
  signOut.addEventListener("click", async () => {
    signOut.disabled = true;
    try {
      await apiFetch(apiBase, "/auth/logout", { method: "POST" });
    } catch {
      /* still leave local session UI */
    }
    clearStoredSessionToken(apiBase);
    const signIn = resolveSignInPageUrl(signInPath, location.href);
    signIn.searchParams.set("return", `${location.pathname}${location.search}`);
    location.replace(signIn.href);
  });

  panel.append(who, mySessions, settings, signOut);
  root.append(trigger, panel);

  trigger.addEventListener("click", () => {
    const open = !root.classList.contains("is-open");
    closeMenus(root);
    root.classList.toggle("is-open", open);
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
  });
  document.addEventListener("click", (event) => {
    if (!root.contains(/** @type {Node} */ (event.target))) {
      root.classList.remove("is-open");
      trigger.setAttribute("aria-expanded", "false");
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !root.classList.contains("is-open")) return;
    event.preventDefault();
    root.classList.remove("is-open");
    trigger.setAttribute("aria-expanded", "false");
    trigger.focus();
  });

  document.querySelectorAll("[data-hide-when-signed-in]").forEach((el) => {
    if (el instanceof HTMLElement) el.hidden = true;
  });
  document.querySelectorAll("[data-show-when-signed-in]").forEach((el) => {
    if (el instanceof HTMLElement) el.hidden = false;
  });
  window.dispatchEvent(new Event("cntxt-auth-changed"));

  return true;
}
