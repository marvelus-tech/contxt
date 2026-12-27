import { apiFetch } from "./app/api-client.js";
import { getStoredSessionToken, runAuthHandoff } from "./app/api-session.js";

/** Directory URL so app-relative assets resolve on static hosts (/cntxt/app/). */
export function resolveSignInPageUrl(signInPath, locationHref) {
  const url = new URL(signInPath, locationHref);
  if (url.pathname.endsWith("/index.html")) {
    url.pathname = url.pathname.slice(0, -"index.html".length);
  }
  if (!url.pathname.endsWith("/")) {
    url.pathname = `${url.pathname}/`;
  }
  return url;
}

async function loadConfig(apiConfigPath) {
  try {
    const res = await fetch(apiConfigPath, { cache: "no-store" });
    if (!res.ok) return { apiBaseUrl: "" };
    return await res.json();
  } catch {
    return { apiBaseUrl: "" };
  }
}

function showAuthBanner(message, { retry } = {}) {
  const existing = document.getElementById("cntxt-auth-banner");
  if (existing) existing.remove();
  const banner = document.createElement("div");
  banner.id = "cntxt-auth-banner";
  banner.className = "status-banner is-bad";
  banner.setAttribute("role", "alert");
  banner.textContent = message;
  if (retry) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-secondary";
    btn.textContent = "Try again";
    btn.style.marginLeft = "0.75rem";
    btn.addEventListener("click", () => location.reload());
    banner.append(" ", btn);
  }
  document.body.prepend(banner);
}

/**
 * Redirect unauthenticated users to sign-in once, with a return path the API accepts (/cntxt/...).
 * Signed-out visitors go to sign-in. A saved session that cannot be checked shows a retryable banner.
 * @param {{ apiConfigPath: string; signInPath: string; returnPath: string }} opts
 * @returns {Promise<boolean>} true when signed in; otherwise redirects or shows an error and returns false
 */
export async function ensureSignedIn({ apiConfigPath, signInPath, returnPath }) {
  const config = await loadConfig(apiConfigPath);
  const apiBase = config.apiBaseUrl?.trim() ?? "";

  if (!apiBase) {
    showAuthBanner("Sign-in is not enabled on this site yet.");
    return false;
  }

  const handoff = await runAuthHandoff(apiConfigPath, { signInPath });
  if (!handoff.ok) return false;

  let me;
  try {
    me = await apiFetch(apiBase, "/api/me");
  } catch (err) {
    // No saved session means this visitor still needs to sign in.
    if (!getStoredSessionToken(apiBase)) {
      const signIn = resolveSignInPageUrl(signInPath, location.href);
      const path = returnPath.startsWith("/") ? returnPath : `/${returnPath.replace(/^\//, "")}`;
      signIn.searchParams.set("return", path);
      location.replace(signIn.href);
      await new Promise(() => {});
      return false;
    }
    const message =
      err instanceof Error
        ? err.message
        : "Could not reach the account service. Check your connection and try again.";
    showAuthBanner(message, { retry: true });
    return false;
  }

  if (me?.authenticated) return true;

  const signIn = resolveSignInPageUrl(signInPath, location.href);
  const path = returnPath.startsWith("/") ? returnPath : `/${returnPath.replace(/^\//, "")}`;
  signIn.searchParams.set("return", path);
  location.replace(signIn.href);
  await new Promise(() => {});
  return false;
}