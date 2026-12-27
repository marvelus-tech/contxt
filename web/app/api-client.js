/**
 * Browser helper for contxt-api (bearer session + JSON).
 */

import {
  bootstrapSessionFromUrl,
  clearStoredSessionToken,
  getStoredSessionToken,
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

export async function apiFetch(base, path, init = {}) {
  const root = String(base ?? "").trim();
  if (root) {
    await bootstrapSessionFromUrl(root, (exchangePath, exchangeInit) =>
      apiFetchUncached(root, exchangePath, exchangeInit),
    );
  }
  return apiFetchUncached(base, path, init);
}

export function googleStartUrl(base, returnPath) {
  const q = new URLSearchParams({ return: returnPath });
  return `${apiUrl(base, "/auth/google/start")}?${q}`;
}

export { clearStoredSessionToken };