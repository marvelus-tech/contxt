import { createMagicRawToken, hashMagicToken } from "./magic-link.js";

/** One-time codes handed to GitHub Pages after OAuth or magic-link verify. */
export const AUTH_EXCHANGE_QUERY_PARAM = "cntxt_exchange";

/** Default TTL for exchange codes (seconds). */
export const AUTH_EXCHANGE_TTL_SEC = 120;

export function createAuthExchangeRawCode(): string {
  return createMagicRawToken();
}

export function hashAuthExchangeCode(code: string): string {
  return hashMagicToken(code);
}

export function appendExchangeToPagesUrl(pagesUrl: string, rawCode: string): string {
  const u = new URL(pagesUrl);
  u.searchParams.set(AUTH_EXCHANGE_QUERY_PARAM, rawCode);
  return u.toString();
}

export function parseBearerSessionToken(
  authorization: string | null,
): string | null {
  if (!authorization) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  return match?.[1] ?? null;
}

/** Compare stored ISO-8601 timestamps (e.g. 2026-01-01T12:00:00.000Z). */
export function isExpiredIsoTimestamp(expiresAt: string, nowMs = Date.now()): boolean {
  return expiresAt < new Date(nowMs).toISOString();
}

export async function insertAuthExchangeCode(
  db: {
    prepare(query: string): {
      bind(...args: unknown[]): { run(): Promise<unknown> };
    };
  },
  sessionId: string,
  rawCode: string,
  ttlSec = AUTH_EXCHANGE_TTL_SEC,
): Promise<void> {
  const expiresAt = new Date(Date.now() + ttlSec * 1000).toISOString();
  await db
    .prepare(
      `INSERT INTO auth_exchange_codes (code_hash, session_id, expires_at) VALUES (?, ?, ?)`,
    )
    .bind(hashAuthExchangeCode(rawCode), sessionId, expiresAt)
    .run();
}