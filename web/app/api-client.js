/**
 * Browser helper for contxt-api (credentials + JSON).
 */

import { friendlyApiError } from "../api-friendly.js";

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

export async function apiFetch(base, path, init = {}) {
  const url = apiUrl(base, path);
  if (!url) throw new Error("API is not configured on this site.");
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  let res;
  try {
    res = await fetch(url, {
      ...init,
      headers,
      credentials: "include",
    });
  } catch (err) {
    throw new Error(friendlyApiError(err));
  }
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = data?.error ?? friendlyApiError(null, res.status);
    throw new Error(typeof msg === "string" ? msg : friendlyApiError(null, res.status));
  }
  return data;
}

export function googleStartUrl(base, returnPath) {
  const q = new URLSearchParams({ return: returnPath });
  return `${apiUrl(base, "/auth/google/start")}?${q}`;
}