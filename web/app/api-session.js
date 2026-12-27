/**
 * Cross-site session bearer for contxt-api (GitHub Pages).
 */

const STORAGE_PREFIX = "cntxt_session_bearer:";

function resolveSignInPageUrl(signInPath, locationHref) {
  const url = new URL(signInPath, locationHref);
  if (url.pathname.endsWith("/index.html")) {
    url.pathname = url.pathname.slice(0, -"index.html".length);
  }
  if (!url.pathname.endsWith("/")) url.pathname = `${url.pathname}/`;
  return url;
}
export const AUTH_EXCHANGE_PARAM = "cntxt_exchange";

const handoffState =
  globalThis.__cntxtAuthHandoff ??
  (globalThis.__cntxtAuthHandoff = {
    promises: new Map(),
    consumedCodes: new Set(),
  });

export function storageKey(apiBase) {
  return `${STORAGE_PREFIX}${String(apiBase ?? "").replace(/\/$/, "")}`;
}

export function getStoredSessionToken(apiBase) {
  try {
    return localStorage.getItem(storageKey(apiBase));
  } catch {
    return null;
  }
}

export function setStoredSessionToken(apiBase, token) {
  try {
    const key = storageKey(apiBase);
    if (token) localStorage.setItem(key, token);
    else localStorage.removeItem(key);
  } catch {
    /* quota / private mode */
  }
}

export function clearStoredSessionToken(apiBase) {
  setStoredSessionToken(apiBase, null);
}

/**
 * Other tabs clear local bearer when sign-out removes the storage key.
 * @param {string} apiBase
 * @param {() => void} onRevoked
 */
export function watchSessionRevocation(apiBase, onRevoked) {
  const key = storageKey(apiBase);
  window.addEventListener("storage", (event) => {
    if (event.key === key && !event.newValue) onRevoked();
  });
}

export function showAuthHandoffError(message, signInPath) {
  const existing = document.getElementById("cntxt-auth-banner");
  if (existing) existing.remove();
  const banner = document.createElement("div");
  banner.id = "cntxt-auth-banner";
  banner.className = "status-banner is-bad";
  banner.setAttribute("role", "alert");
  banner.textContent = message;
  if (signInPath) {
    const link = document.createElement("a");
    link.href = signInPath;
    link.className = "btn-secondary";
    link.style.marginLeft = "0.75rem";
    link.textContent = "Sign in again";
    banner.append(" ", link);
  }
  document.body.prepend(banner);
}

/**
 * @param {string} apiBase
 * @param {(path: string, init?: RequestInit) => Promise<{ sessionToken?: string; error?: string }>} exchangeFetch
 * @param {{ signInPath?: string }} [opts]
 * @returns {Promise<{ ok: boolean; error?: string }>}
 */
export async function bootstrapSessionFromUrl(apiBase, exchangeFetch, opts = {}) {
  const base = String(apiBase ?? "").trim();
  if (!base) return { ok: true };

  const url = new URL(location.href);
  const code = url.searchParams.get(AUTH_EXCHANGE_PARAM);
  if (!code) return { ok: true };

  if (handoffState.consumedCodes.has(code)) {
    const pending = handoffState.promises.get(code);
    if (pending) await pending;
    return { ok: Boolean(getStoredSessionToken(base)) };
  }

  let pending = handoffState.promises.get(code);
  if (!pending) {
    pending = (async () => {
      try {
        const data = await exchangeFetch("/auth/session/exchange", {
          method: "POST",
          body: JSON.stringify({ code }),
        });
        const token = data?.sessionToken;
        if (typeof token !== "string" || !token.length) {
          throw new Error(data?.error ?? "Sign-in could not be completed. Try again.");
        }
        setStoredSessionToken(base, token);
        handoffState.consumedCodes.add(code);
        url.searchParams.delete(AUTH_EXCHANGE_PARAM);
        const clean = `${url.pathname}${url.search}${url.hash}`;
        history.replaceState(null, "", clean);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Sign-in could not be completed. Try again.";
        const signIn = opts.signInPath
          ? resolveSignInPageUrl(opts.signInPath, location.href).href
          : "";
        showAuthHandoffError(msg, signIn);
        throw err;
      }
    })();
    handoffState.promises.set(code, pending);
  }

  try {
    await pending;
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Sign-in could not be completed.",
    };
  }
}

/**
 * Run auth handoff when landing with cntxt_exchange (any return page).
 * @param {string} apiConfigPath
 * @param {{ signInPath?: string; exchangeFetch?: typeof defaultExchangeFetch }} [opts]
 */
export async function runAuthHandoff(apiConfigPath, opts = {}) {
  let config;
  try {
    const res = await fetch(apiConfigPath, { cache: "no-store" });
    config = res.ok ? await res.json() : { apiBaseUrl: "" };
  } catch {
    config = { apiBaseUrl: "" };
  }
  const apiBase = config.apiBaseUrl?.trim() ?? "";
  if (!apiBase) return { ok: true };
  const exchangeFetch = opts.exchangeFetch ?? defaultExchangeFetch(apiBase);
  return bootstrapSessionFromUrl(apiBase, exchangeFetch, {
    signInPath: opts.signInPath,
  });
}

function defaultExchangeFetch(apiBase) {
  return async (path, init) => {
    const root = apiBase.replace(/\/$/, "");
    const url = `${root}${path.startsWith("/") ? path : `/${path}`}`;
    const res = await fetch(url, {
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
      credentials: "omit",
    });
    const text = await res.text();
    let data;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    if (!res.ok) {
      throw new Error(data?.error ?? `Request failed (${res.status})`);
    }
    return data;
  };
}