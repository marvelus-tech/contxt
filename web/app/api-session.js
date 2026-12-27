/**
 * Session bearer for cross-site API calls (GitHub Pages to contxt-api).
 * HttpOnly cookies on the API host are not sent on cross-site fetch (SameSite=Lax).
 */

const STORAGE_PREFIX = "cntxt_session_bearer:";

function storageKey(apiBase) {
  return `${STORAGE_PREFIX}${String(apiBase ?? "").replace(/\/$/, "")}`;
}

export function getStoredSessionToken(apiBase) {
  try {
    return sessionStorage.getItem(storageKey(apiBase));
  } catch {
    return null;
  }
}

export function setStoredSessionToken(apiBase, token) {
  try {
    if (token) sessionStorage.setItem(storageKey(apiBase), token);
    else sessionStorage.removeItem(storageKey(apiBase));
  } catch {
    /* ignore quota / private mode */
  }
}

export function clearStoredSessionToken(apiBase) {
  setStoredSessionToken(apiBase, null);
}

const bootstrapByBase = new Map();

/**
 * Consume ?cntxt_exchange= from the URL (one-time code from OAuth or magic link).
 * @param {string} apiBase
 * @param {(path: string, init?: RequestInit) => Promise<unknown>} rawFetch
 */
export async function bootstrapSessionFromUrl(apiBase, rawFetch) {
  const base = String(apiBase ?? "").trim();
  if (!base) return;
  let pending = bootstrapByBase.get(base);
  if (!pending) {
    pending = (async () => {
      const url = new URL(location.href);
      const code = url.searchParams.get("cntxt_exchange");
      if (!code) return;
      url.searchParams.delete("cntxt_exchange");
      const clean = `${url.pathname}${url.search}${url.hash}`;
      history.replaceState(null, "", clean);
      const data = await rawFetch("/auth/session/exchange", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      const token = data?.sessionToken;
      if (typeof token === "string" && token.length > 0) {
        setStoredSessionToken(base, token);
      }
    })();
    bootstrapByBase.set(base, pending);
  }
  await pending;
}