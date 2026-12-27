import { apiFetch } from "./app/api-client.js";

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

/**
 * Redirect unauthenticated users to sign-in once, with a return path the API accepts (/cntxt/...).
 * @param {{ apiConfigPath: string; signInPath: string; returnPath: string }} opts
 * @returns {Promise<boolean>} true when signed in; otherwise redirects or shows an error and returns false
 */
export async function ensureSignedIn({ apiConfigPath, signInPath, returnPath }) {
  const config = await loadConfig(apiConfigPath);
  const apiBase = config.apiBaseUrl?.trim() ?? "";

  if (!apiBase) {
    const banner = document.createElement("div");
    banner.className = "status-banner is-bad";
    banner.setAttribute("role", "alert");
    banner.textContent = "Sign-in is not enabled on this site yet.";
    document.body.prepend(banner);
    return false;
  }

  const me = await apiFetch(apiBase, "/api/me").catch(() => null);
  if (me?.authenticated) return true;

  const signIn = resolveSignInPageUrl(signInPath, location.href);
  const path = returnPath.startsWith("/") ? returnPath : `/${returnPath.replace(/^\//, "")}`;
  signIn.searchParams.set("return", path);
  location.replace(signIn.href);
  // Halt this module until navigation completes (avoids uncaught errors after redirect).
  await new Promise(() => {});
  return false;
}