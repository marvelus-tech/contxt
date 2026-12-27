/**
 * Browser helper for contxt-api (bearer session + JSON).
 */

import {
  bootstrapSessionFromUrl,
  clearStoredSessionToken,
  getStoredSessionToken,
  watchSessionRevocation,
} from "./api-session.js";

export async function loadApiConfig() {
  try {
    const res = await fetch("./api-config.json", { cache: "no-store" });
    if (!res.ok) return { apiBaseUrl: "" };
    return await res.json();
  } catch {
    return { apiBaseUrl: "" };
  }
}

export function apiUrl(base, path) {
  const root = String(base ?? "").replace(/\/$/, "");
  if (!root) return "";
  return `${root}${path.startsWith("/") ? path : `/${path}`}`;
}

/** @param {string} apiBase @param {string} requestUrl */
export function isCntxtApiRequestUrl(apiBase, requestUrl) {
  const base = String(apiBase ?? "").trim();
  if (!base || !requestUrl) return false;
  try {
    const apiOrigin = new URL(apiUrl(base, "/")).origin;
    const targetOrigin = new URL(requestUrl, apiUrl(base, "/")).origin;
    return targetOrigin === apiOrigin;
  } catch {
    return false;
  }
}

async function apiFetchUncached(base, path, init = {}) {
  const url = apiUrl(base, path);
  if (!url) throw new Error("API is not configured on this site.");
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const token = getStoredSessionToken(base);
  if (token && !headers.has("authorization")) {
    headers.set("authorization", `Bearer ${token}`);
  }
  const res = await fetch(url, {
    ...init,
    headers,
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
    const msg = data?.error ?? `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data;
}

const bootstrappedBases = new Set();

async function ensureBootstrap(base) {
  const root = String(base ?? "").trim();
  if (!root || bootstrappedBases.has(root)) return;
  const handoff = await bootstrapSessionFromUrl(root, (exchangePath, exchangeInit) =>
    apiFetchUncached(root, exchangePath, exchangeInit),
  );
  if (handoff.ok === false) {
    throw new Error(handoff.error ?? "Sign-in could not be completed.");
  }
  bootstrappedBases.add(root);
  if (!ensureBootstrap.revocationWired) {
    ensureBootstrap.revocationWired = true;
    watchSessionRevocation(root, () => {
      for (const key of bootstrappedBases) bootstrappedBases.delete(key);
    });
  }
}

export async function apiFetch(base, path, init = {}) {
  const root = String(base ?? "").trim();
  if (root) await ensureBootstrap(root);
  return apiFetchUncached(base, path, init);
}

/**
 * fetch() wrapper: attaches bearer only for requests to the CNTXT API origin.
 * @param {string} apiBase
 */
export function createAuthenticatedFetch(apiBase) {
  const base = String(apiBase ?? "").trim();
  return async (input, init) => {
    if (!base) {
      return input instanceof Request ? fetch(input, init) : fetch(input, init);
    }
    await ensureBootstrap(base);

    const token = getStoredSessionToken(base);

    if (input instanceof Request) {
      const merged =
        init !== undefined ? new Request(input, init) : input;
      const headers = new Headers(merged.headers);
      if (
        token &&
        !headers.has("authorization") &&
        isCntxtApiRequestUrl(base, merged.url)
      ) {
        headers.set("authorization", `Bearer ${token}`);
      }
      const req = new Request(merged, { headers });
      return fetch(req, { credentials: "omit" });
    }

    let url = typeof input === "string" ? input : input.href;
    if (typeof input === "string" && input.startsWith("/")) {
      url = apiUrl(base, input);
    }
    const headers = new Headers(init?.headers);
    if (
      token &&
      !headers.has("authorization") &&
      isCntxtApiRequestUrl(base, url)
    ) {
      headers.set("authorization", `Bearer ${token}`);
    }
    return fetch(url, { ...init, headers, credentials: "omit" });
  };
}

export function googleStartUrl(base, returnPath) {
  const q = new URLSearchParams({ return: returnPath });
  return `${apiUrl(base, "/auth/google/start")}?${q}`;
}

export { clearStoredSessionToken };