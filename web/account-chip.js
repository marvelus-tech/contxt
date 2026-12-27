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

/**
 * @param {{ apiConfigPath: string; signInPath: string; rootId?: string }} opts
 */
export async function mountAccountChip({
  apiConfigPath,
  signInPath,
  rootId = "account-chip",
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
  root.replaceChildren();

  const label = document.createElement("span");
  label.className = "account-chip__email";
  label.title = email;
  label.textContent = email;

  const prefix = document.createElement("span");
  prefix.className = "account-chip__prefix";
  prefix.textContent = "Signed in as ";

  const signOut = document.createElement("button");
  signOut.type = "button";
  signOut.className = "account-chip__signout text-btn";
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

  root.hidden = false;
  root.append(prefix, label, document.createTextNode(" · "), signOut);

  document.querySelectorAll("[data-hide-when-signed-in]").forEach((el) => {
    if (el instanceof HTMLElement) el.hidden = true;
  });
  document.querySelectorAll("[data-show-when-signed-in]").forEach((el) => {
    if (el instanceof HTMLElement) el.hidden = false;
  });

  return true;
}