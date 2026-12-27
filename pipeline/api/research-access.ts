import { pickAllowedOrigin } from "./cors.js";
import type { UserRow } from "./types.js";

export const RESEARCH_LIMITS = { maxHits: 40, windowMs: 60 * 60 * 1000 };

export type ResearchAccessResult =
  | { ok: true; user: UserRow }
  | { ok: false; status: number; error: string; retryAfterSec?: number };

/**
 * Live research is account-gated (same as Record). Rejects cross-origin browser calls
 * when an Origin header is present but not allowlisted.
 */
export function assertResearchAccess(
  request: Request,
  allowed: string[],
  user: UserRow | null,
): ResearchAccessResult {
  const originHeader = request.headers.get("origin");
  if (originHeader && !pickAllowedOrigin(request, allowed)) {
    return { ok: false, status: 403, error: "Origin not allowed." };
  }
  if (!user) {
    return { ok: false, status: 401, error: "Sign in required." };
  }
  return { ok: true, user };
}