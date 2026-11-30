/**
 * HttpOnly session cookie: HMAC-signed payload { sid, uid, exp }.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export interface SessionCookiePayload {
  sid: string;
  uid: string;
  exp: number;
}

export function signSessionPayload(
  payload: SessionCookiePayload,
  secret: string,
): string {
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = base64UrlEncode(
    createHmac("sha256", secret).update(body).digest(),
  );
  return `${body}.${sig}`;
}

export function verifySessionCookie(
  value: string | null | undefined,
  secret: string,
  now = Date.now(),
): SessionCookiePayload | null {
  if (!value || !secret) return null;
  const parts = value.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = base64UrlEncode(
    createHmac("sha256", secret).update(body).digest(),
  );
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  } catch {
    return null;
  }
  let payload: SessionCookiePayload;
  try {
    payload = JSON.parse(base64UrlDecode(body)) as SessionCookiePayload;
  } catch {
    return null;
  }
  if (!payload.sid || !payload.uid || typeof payload.exp !== "number") return null;
  if (payload.exp * 1000 < now) return null;
  return payload;
}

export function sessionCookieHeader(
  token: string,
  maxAgeSec: number,
  secure = true,
): string {
  const parts = [
    `cntxt_session=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSec}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookieHeader(secure = true): string {
  const parts = [
    "cntxt_session=",
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function parseCookieHeader(
  header: string | null,
  name: string,
): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

function base64UrlEncode(buf: Buffer | string): string {
  const b = typeof buf === "string" ? Buffer.from(buf, "utf8") : buf;
  return b
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlDecode(s: string): string {
  const padded = s.replace(/-/g, "+").replace(/_/g, "/");
  const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  return Buffer.from(padded + pad, "base64").toString("utf8");
}