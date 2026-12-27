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

async function ensureBootstrap(base, init = {}) {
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
 * fetch() compatible client that attaches the session bearer for API calls.
 * @param {string} apiBase
 */
export function createAuthenticatedFetch(apiBase) {
  const base = String(apiBase ?? "").trim();
  return async (input, init = {}) => {
    if (!base) return fetch(input, init);
    await ensureBootstrap(base);
    let url = input;
    if (typeof input === "string") {
      if (input.startsWith("/")) url = apiUrl(base, input);
      else if (input.startsWith(base)) url = input;
    }
    const headers = new Headers(init.headers);
    const token = getStoredSessionToken(base);
    if (token && !headers.has("authorization")) {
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