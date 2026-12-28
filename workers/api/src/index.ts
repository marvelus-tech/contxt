import {
  allowedOrigins,
  jsonResponse,
  pickAllowedOrigin,
  withCors,
} from "../../../pipeline/api/cors.js";
import {
  appendExchangeToPagesUrl,
  AUTH_EXCHANGE_TTL_SEC,
  createAuthExchangeRawCode,
  hashAuthExchangeCode,
  insertAuthExchangeCode,
  isExpiredIsoTimestamp,
  parseBearerSessionToken,
} from "../../../pipeline/api/auth-exchange.js";
import {
  clearSessionCookieHeader,
  parseCookieHeader,
  sessionCookieHeader,
  signSessionPayload,
  verifySessionCookie,
} from "../../../pipeline/api/cookies.js";
import {
  exchangeGoogleCode,
  googleAuthStartUrl,
} from "../../../pipeline/api/google-oauth.js";
import { newId } from "../../../pipeline/api/ids.js";
import {
  createMagicRawToken,
  hashMagicToken,
  MAGIC_REQUEST_OK,
  magicVerifyUrl,
  sendMagicEmail,
} from "../../../pipeline/api/magic-link.js";
import { sanitizeReturnPath } from "../../../pipeline/api/return-path.js";
import {
  AUTH_ATTEMPT_LIMITS,
  createMemoryRateLimiter,
  MAGIC_LINK_LIMITS,
} from "../../../pipeline/api/rate-limit.js";
import { assertSessionOwned, canReadSnapshot } from "../../../pipeline/api/session-policy.js";
import { slugifyTitle, uniqueSlug } from "../../../pipeline/api/slug.js";
import {
  assertResearchAccess,
  RESEARCH_LIMITS,
} from "../../../pipeline/api/research-access.js";
import { researchLiveClaim } from "../../../pipeline/api/live-research.js";
import {
  deleteUserKnowledge,
  enabledKnowledgeBaseIds,
  exportUserKnowledge,
  handleKnowledgeApi,
  researchWithKnowledge,
} from "../../../pipeline/api/knowledge-api.js";
import { redactPrivateKnowledgeFromSnapshot } from "../../../pipeline/api/knowledge-retrieve.js";
import type { ApiEnv, SessionRow, SessionSnapshotPayload, UserRow } from "../../../pipeline/api/types.js";

const magicLimiter = createMemoryRateLimiter(
  MAGIC_LINK_LIMITS.maxHits,
  MAGIC_LINK_LIMITS.windowMs,
);
const authLimiter = createMemoryRateLimiter(
  AUTH_ATTEMPT_LIMITS.maxHits,
  AUTH_ATTEMPT_LIMITS.windowMs,
);
const researchLimiter = createMemoryRateLimiter(
  RESEARCH_LIMITS.maxHits,
  RESEARCH_LIMITS.windowMs,
);

function clientKey(request: Request): string {
  return request.headers.get("cf-connecting-ip") ?? "anonymous";
}

function apiPublicUrl(request: Request, env: ApiEnv): string {
  if (env.API_PUBLIC_URL) return env.API_PUBLIC_URL.replace(/\/$/, "");
  const url = new URL(request.url);
  return `${url.protocol}//${url.host}`;
}

function sessionTtlSec(env: ApiEnv): number {
  const days = Number(env.SESSION_TTL_DAYS ?? "30");
  return Math.max(1, days) * 86_400;
}

function magicTtlMinutes(env: ApiEnv): number {
  return Math.max(5, Number(env.MAGIC_LINK_TTL_MINUTES ?? "30"));
}

function snapshotMaxBytes(env: ApiEnv): number {
  return Number(env.SNAPSHOT_MAX_BYTES ?? "2097152");
}

function pagesReturnUrl(origin: string | null, path: string): string {
  const base = origin ?? "https://marvelus-tech.github.io";
  return `${base.replace(/\/$/, "")}${path}`;
}

async function getUser(db: D1Database, userId: string): Promise<UserRow | null> {
  return db
    .prepare("SELECT id, email, google_sub, created_at FROM users WHERE id = ?")
    .bind(userId)
    .first<UserRow>();
}

async function createServerSession(
  env: ApiEnv,
  userId: string,
): Promise<{ sid: string; cookie: string; sessionToken: string }> {
  const sid = newId("ssn");
  const ttl = sessionTtlSec(env);
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
  await env.DB.prepare(
    "INSERT INTO server_sessions (id, user_id, expires_at) VALUES (?, ?, ?)",
  )
    .bind(sid, userId, expiresAt)
    .run();
  const token = signSessionPayload(
    { sid, uid: userId, exp: Math.floor(Date.now() / 1000) + ttl },
    env.SESSION_SECRET!,
  );
  const cookie = sessionCookieHeader(token, ttl, true);
  return { sid, cookie, sessionToken: token };
}

function sessionPayloadFromRequest(
  request: Request,
  secret: string,
): ReturnType<typeof verifySessionCookie> {
  const bearer = parseBearerSessionToken(request.headers.get("authorization"));
  if (bearer) {
    const fromBearer = verifySessionCookie(bearer, secret);
    if (fromBearer) return fromBearer;
  }
  const raw = parseCookieHeader(request.headers.get("cookie"), "cntxt_session");
  return verifySessionCookie(raw, secret);
}

async function resolveAuthUser(
  request: Request,
  env: ApiEnv,
): Promise<UserRow | null> {
  const secret = env.SESSION_SECRET;
  if (!secret) return null;
  const payload = sessionPayloadFromRequest(request, secret);
  if (!payload) return null;
  const row = await env.DB.prepare(
    "SELECT id, expires_at FROM server_sessions WHERE id = ? AND user_id = ?",
  )
    .bind(payload.sid, payload.uid)
    .first<{ id: string; expires_at: string }>();
  if (!row || isExpiredIsoTimestamp(row.expires_at)) return null;
  return getUser(env.DB, payload.uid);
}

async function redirectAfterSignIn(
  env: ApiEnv,
  request: Request,
  userId: string,
  returnTo: string,
): Promise<Response> {
  const { sid, cookie } = await createServerSession(env, userId);
  const rawExchange = createAuthExchangeRawCode();
  await insertAuthExchangeCode(env.DB, sid, rawExchange, AUTH_EXCHANGE_TTL_SEC);
  const pagesDest = pagesReturnUrl(
    pickAllowedOrigin(request, allowedOrigins(env.API_ALLOWED_ORIGINS)),
    returnTo,
  );
  const dest = appendExchangeToPagesUrl(pagesDest, rawExchange);
  return new Response(null, {
    status: 302,
    headers: {
      location: dest,
      "set-cookie": cookie,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  });
}

async function listUserSessions(db: D1Database, userId: string): Promise<SessionRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, user_id, title, slug, visibility, r2_key, share_token, created_at, updated_at, deleted_at
       FROM sessions WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC`,
    )
    .bind(userId)
    .all<SessionRow>();
  return results ?? [];
}

async function getSessionRow(
  db: D1Database,
  id: string,
): Promise<SessionRow | null> {
  return db
    .prepare(
      `SELECT id, user_id, title, slug, visibility, r2_key, share_token, created_at, updated_at, deleted_at
       FROM sessions WHERE id = ?`,
    )
    .bind(id)
    .first<SessionRow>();
}

function sessionListItem(row: SessionRow) {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    visibility: row.visibility,
    hasShareLink: Boolean(row.share_token),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function logSessionEvent(
  db: D1Database,
  sessionId: string,
  userId: string,
  kind: string,
  detail?: string,
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO session_events (session_id, user_id, kind, detail) VALUES (?, ?, ?, ?)",
    )
    .bind(sessionId, userId, kind, detail ?? null)
    .run();
}

export default {
  async fetch(request: Request, env: ApiEnv): Promise<Response> {
    const allowed = allowedOrigins(env.API_ALLOWED_ORIGINS);
    const origin = pickAllowedOrigin(request, allowed);
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      const headers = new Headers({
        ...Object.fromEntries(
          Object.entries({
            "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
            "access-control-allow-headers": "content-type, authorization",
            "access-control-max-age": "86400",
            ...(origin
              ? {
                  "access-control-allow-origin": origin,
                  "access-control-allow-credentials": "true",
                  vary: "Origin",
                }
              : { vary: "Origin" }),
          }),
        ),
      });
      return new Response(null, { status: 204, headers });
    }

  const respond = (body: unknown, status: number, extraHeaders?: HeadersInit) =>
    jsonResponse(body, status, origin, extraHeaders);

  if (url.pathname === "/health") {
    const configured = Boolean(
      env.SESSION_SECRET && (env.GOOGLE_CLIENT_ID || env.RESEND_API_KEY),
    );
    return respond({ ok: true, service: "contxt-api", configured }, 200);
  }

  // --- Google OAuth ---
  if (url.pathname === "/auth/google/start" && request.method === "GET") {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.SESSION_SECRET) {
      return respond({ error: "Google sign-in is not configured." }, 503);
    }
    const returnTo = sanitizeReturnPath(url.searchParams.get("return"), "/cntxt/app/");
    const state = Buffer.from(
      JSON.stringify({ returnTo, nonce: newId("st") }),
    ).toString("base64url");
    const redirectUri = `${apiPublicUrl(request, env)}${env.GOOGLE_REDIRECT_PATH ?? "/auth/google/callback"}`;
    const start = googleAuthStartUrl(env.GOOGLE_CLIENT_ID, redirectUri, state);
    return Response.redirect(start, 302);
  }

  if (url.pathname === "/auth/google/callback" && request.method === "GET") {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.SESSION_SECRET) {
      return respond({ error: "Google sign-in is not configured." }, 503);
    }
    const limit = authLimiter.allow(`google:${clientKey(request)}`);
    if (!limit.allowed) {
      return respond({ error: "Too many sign-in attempts. Try again later." }, 429);
    }
    const code = url.searchParams.get("code");
    const stateRaw = url.searchParams.get("state");
    if (!code || !stateRaw) {
      return respond({ error: "Sign-in was interrupted." }, 400);
    }
    let returnTo = "/cntxt/app/";
    try {
      const state = JSON.parse(Buffer.from(stateRaw, "base64url").toString("utf8")) as {
        returnTo?: string;
      };
      returnTo = sanitizeReturnPath(state.returnTo, "/cntxt/app/");
    } catch {
      // keep default
    }
    const redirectUri = `${apiPublicUrl(request, env)}${env.GOOGLE_REDIRECT_PATH ?? "/auth/google/callback"}`;
    try {
      const profile = await exchangeGoogleCode(
        {
          clientId: env.GOOGLE_CLIENT_ID,
          clientSecret: env.GOOGLE_CLIENT_SECRET,
          redirectUri,
        },
        code,
      );
      let user = await env.DB.prepare(
        "SELECT id, email, google_sub, created_at FROM users WHERE google_sub = ?",
      )
        .bind(profile.sub)
        .first<UserRow>();
      if (!user) {
        const id = newId("usr");
        await env.DB.prepare(
          "INSERT INTO users (id, email, google_sub) VALUES (?, ?, ?)",
        )
          .bind(id, profile.email, profile.sub)
          .run();
        user = await getUser(env.DB, id);
      } else if (profile.email && !user.email) {
        await env.DB.prepare("UPDATE users SET email = ? WHERE id = ?")
          .bind(profile.email, user.id)
          .run();
      }
      if (!user) return respond({ error: "Could not create account." }, 500);
      return redirectAfterSignIn(env, request, user.id, returnTo);
    } catch (err) {
      console.error(JSON.stringify({ message: "google callback error", err: String(err) }));
      return respond({ error: "Google sign-in failed." }, 502);
    }
  }

  // --- Magic link ---
  if (url.pathname === "/auth/magic/request" && request.method === "POST") {
    const limit = magicLimiter.allow(`magic:${clientKey(request)}`);
    if (!limit.allowed) {
      return respond(
        { error: "Too many requests. Try again later.", retryAfterSec: limit.retryAfterSec },
        429,
      );
    }
    let body: { email?: string; return?: string };
    try {
      body = (await request.json()) as { email?: string; return?: string };
    } catch {
      return respond({ error: "Invalid JSON body." }, 400);
    }
    const magicReturn = sanitizeReturnPath(body.return);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!email || !email.includes("@")) {
      return respond(MAGIC_REQUEST_OK, 200);
    }
    if (!env.RESEND_API_KEY || !env.SESSION_SECRET) {
      return respond(MAGIC_REQUEST_OK, 200);
    }
  const rawToken = createMagicRawToken();
    const tokenHash = hashMagicToken(rawToken);
    const expiresAt = new Date(
      Date.now() + magicTtlMinutes(env) * 60 * 1000,
    ).toISOString();
    let user = await env.DB.prepare(
      "SELECT id, email, google_sub, created_at FROM users WHERE email = ?",
    )
      .bind(email)
      .first<UserRow>();
    const userId = user?.id ?? null;
    await env.DB.prepare(
      `INSERT INTO auth_magic_tokens (token_hash, email, user_id, expires_at) VALUES (?, ?, ?, ?)`,
    )
      .bind(tokenHash, email, userId, expiresAt)
      .run();
    const verifyUrl = magicVerifyUrl(
      apiPublicUrl(request, env),
      rawToken,
      body.return ? magicReturn : undefined,
    );
    const fromEmail = env.MAGIC_FROM_EMAIL ?? "CNTXT <signin@cntxt.app>";
    try {
      await sendMagicEmail(env.RESEND_API_KEY, { to: email, verifyUrl, fromEmail });
    } catch (err) {
      console.error(JSON.stringify({ message: "magic email error", err: String(err) }));
    }
    return respond(MAGIC_REQUEST_OK, 200);
  }

  if (url.pathname === "/auth/magic/verify" && request.method === "GET") {
    const token = url.searchParams.get("token") ?? "";
    const returnTo = sanitizeReturnPath(url.searchParams.get("return"));
    if (!token || !env.SESSION_SECRET) {
      return respond({ error: "Invalid or expired link." }, 400);
    }
    const limit = authLimiter.allow(`magic-verify:${clientKey(request)}`);
    if (!limit.allowed) {
      return respond({ error: "Too many attempts. Try again later." }, 429);
    }
    const tokenHash = hashMagicToken(token);
    const row = await env.DB.prepare(
      `SELECT token_hash, email, user_id, expires_at, used_at FROM auth_magic_tokens WHERE token_hash = ?`,
    )
      .bind(tokenHash)
      .first<{
        token_hash: string;
        email: string;
        user_id: string | null;
        expires_at: string;
        used_at: string | null;
      }>();
    if (!row || row.used_at || row.expires_at < new Date().toISOString()) {
      return respond({ error: "Invalid or expired link." }, 400);
    }
    let userId = row.user_id;
    if (!userId) {
      userId = newId("usr");
      await env.DB.prepare("INSERT INTO users (id, email) VALUES (?, ?)")
        .bind(userId, row.email)
        .run();
    }
    await env.DB.prepare(
      "UPDATE auth_magic_tokens SET used_at = datetime('now'), user_id = ? WHERE token_hash = ?",
    )
      .bind(userId, tokenHash)
      .run();
    return redirectAfterSignIn(env, request, userId!, returnTo);
  }

  if (url.pathname === "/auth/session/exchange" && request.method === "POST") {
    if (!env.SESSION_SECRET) {
      return respond({ error: "Sign-in is not configured." }, 503);
    }
    const limit = authLimiter.allow(`exchange:${clientKey(request)}`);
    if (!limit.allowed) {
      return respond({ error: "Too many attempts. Try again later." }, 429);
    }
    let body: { code?: string };
    try {
      body = (await request.json()) as { code?: string };
    } catch {
      return respond({ error: "Invalid JSON body." }, 400);
    }
    const rawCode = typeof body.code === "string" ? body.code.trim() : "";
    if (!rawCode) return respond({ error: "Invalid or expired code." }, 400);
    const codeHash = hashAuthExchangeCode(rawCode);
    const pending = await env.DB.prepare(
      `SELECT session_id, expires_at, used_at FROM auth_exchange_codes WHERE code_hash = ?`,
    )
      .bind(codeHash)
      .first<{
        session_id: string;
        expires_at: string;
        used_at: string | null;
      }>();
    if (!pending || pending.used_at || isExpiredIsoTimestamp(pending.expires_at)) {
      return respond({ error: "Invalid or expired code." }, 400);
    }
    const claim = await env.DB.prepare(
      `UPDATE auth_exchange_codes SET used_at = datetime('now') WHERE code_hash = ? AND used_at IS NULL`,
    )
      .bind(codeHash)
      .run();
    const claimed =
      typeof (claim as { meta?: { changes?: number } }).meta?.changes === "number"
        ? (claim as { meta: { changes: number } }).meta.changes
        : 0;
    if (claimed !== 1) {
      return respond({ error: "Invalid or expired code." }, 400);
    }
    const sessionRow = await env.DB.prepare(
      `SELECT user_id, expires_at FROM server_sessions WHERE id = ?`,
    )
      .bind(pending.session_id)
      .first<{ user_id: string; expires_at: string }>();
    if (!sessionRow || isExpiredIsoTimestamp(sessionRow.expires_at)) {
      return respond({ error: "Invalid or expired code." }, 400);
    }
    const ttl = sessionTtlSec(env);
    const sessionToken = signSessionPayload(
      {
        sid: pending.session_id,
        uid: sessionRow.user_id,
        exp: Math.floor(Date.now() / 1000) + ttl,
      },
      env.SESSION_SECRET,
    );
    return respond({ ok: true, sessionToken }, 200);
  }

  if (url.pathname === "/auth/logout" && request.method === "POST") {
    const secret = env.SESSION_SECRET ?? "";
    const payload = secret ? sessionPayloadFromRequest(request, secret) : null;
    if (payload?.sid) {
      await env.DB.prepare("DELETE FROM server_sessions WHERE id = ?").bind(payload.sid).run();
    }
    return respond({ ok: true }, 200, { "set-cookie": clearSessionCookieHeader(true) });
  }

  if (url.pathname === "/api/me" && request.method === "GET") {
    const user = await resolveAuthUser(request, env);
    if (!user) return respond({ authenticated: false }, 200);
    return respond({
      authenticated: true,
      user: { id: user.id, email: user.email, createdAt: user.created_at },
    });
  }

  if (url.pathname === "/api/research" && request.method === "POST") {
    const researchUser = await resolveAuthUser(request, env);
    const access = assertResearchAccess(request, allowed, researchUser);
    if (!access.ok) {
      const extra =
        access.retryAfterSec !== undefined
          ? { "retry-after": String(access.retryAfterSec) }
          : undefined;
      return respond({ error: access.error, retryAfterSec: access.retryAfterSec }, access.status, extra);
    }
    const limit = researchLimiter.allow(`research:${access.user.id}`);
    if (!limit.allowed) {
      return respond(
        { error: "Too many research requests. Try again later.", retryAfterSec: limit.retryAfterSec },
        429,
        { "retry-after": String(limit.retryAfterSec ?? 60) },
      );
    }
    let body: { text?: string; topicTitle?: string; knowledgeBaseIds?: unknown; context?: string };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return respond({ error: "Invalid JSON body." }, 400);
    }
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (text.length < 4 || text.length > 600) {
      return respond({ error: "Claim text must be between 4 and 600 characters." }, 400);
    }
    const topicTitle = typeof body.topicTitle === "string" ? body.topicTitle.trim() : "";
    const context = typeof body.context === "string" ? body.context.trim().slice(0, 400) : "";
    const knowledgeBaseIds = Array.isArray(body.knowledgeBaseIds)
      ? body.knowledgeBaseIds.map((id) => String(id)).filter(Boolean)
      : await enabledKnowledgeBaseIds(env, access.user.id);
    try {
      const facts = await researchWithKnowledge(
        env,
        access.user,
        text,
        topicTitle,
        knowledgeBaseIds,
        () => researchLiveClaim(text, topicTitle, env, (input, init) => fetch(input, init)),
        context,
      );
      return respond({ facts });
    } catch (err) {
      console.error(JSON.stringify({ message: "research error", err: String(err) }));
      return respond({ error: "Research is temporarily unavailable." }, 502);
    }
  }

  if (url.pathname.startsWith("/api/knowledge")) {
    const knowledgeUser = await resolveAuthUser(request, env);
    const knowledgeResponse = await handleKnowledgeApi(request, env, knowledgeUser, respond);
    if (knowledgeResponse) return knowledgeResponse;
  }

  const publicShareMatch = url.pathname.match(/^\/api\/public\/share\/([^/]+)$/);
  if (publicShareMatch && request.method === "GET") {
    const token = publicShareMatch[1]!;
    const row = await env.DB.prepare(
      `SELECT id, user_id, title, slug, visibility, r2_key, share_token, created_at, updated_at, deleted_at
       FROM sessions WHERE share_token = ? AND deleted_at IS NULL`,
    )
      .bind(token)
      .first<SessionRow>();
    if (!row) return respond({ error: "Not found." }, 404);
    const obj = await env.SNAPSHOTS.get(row.r2_key);
    if (!obj) return respond({ error: "Snapshot missing." }, 404);
    const snapshot = redactPrivateKnowledgeFromSnapshot(await obj.json());
    return respond({
      session: { title: row.title, slug: row.slug, updatedAt: row.updated_at },
      snapshot,
    });
  }

  // --- Sessions CRUD ---
  if (url.pathname === "/api/sessions" && request.method === "GET") {
    const user = await resolveAuthUser(request, env);
    if (!user) return respond({ error: "Sign in required." }, 401);
    const rows = await listUserSessions(env.DB, user.id);
    return respond({ sessions: rows.map(sessionListItem) });
  }

  if (url.pathname === "/api/sessions" && request.method === "POST") {
    const user = await resolveAuthUser(request, env);
    if (!user) return respond({ error: "Sign in required." }, 401);
    const raw = await request.text();
    if (raw.length > snapshotMaxBytes(env)) {
      return respond({ error: "Snapshot is too large." }, 413);
    }
    let body: {
      title?: string;
      slug?: string;
      snapshot?: SessionSnapshotPayload;
    };
    try {
      body = JSON.parse(raw) as typeof body;
    } catch {
      return respond({ error: "Invalid JSON body." }, 400);
    }
    const snapshot = body.snapshot;
    const pageCount = snapshot?.pages?.length ?? 0;
    const timelineCount = Array.isArray(snapshot?.timeline) ? snapshot.timeline.length : 0;
    const transcriptCount = Array.isArray((snapshot as { transcript?: string[] }).transcript)
      ? (snapshot as { transcript?: string[] }).transcript!.length
      : 0;
    if (pageCount < 1 && timelineCount < 1 && transcriptCount < 1) {
      return respond({
        error: "Snapshot must include cited pages, a timeline, or a transcript.",
      }, 400);
    }
    const title = (body.title ?? snapshot.title ?? "Live session").trim().slice(0, 120);
    const existing = new Set((await listUserSessions(env.DB, user.id)).map((s) => s.slug));
    const baseSlug = slugifyTitle(body.slug ?? title);
    const slug = uniqueSlug(baseSlug, existing);
    const sessionId = newId("ses");
    const r2Key = `users/${user.id}/sessions/${sessionId}/snapshot.json`;
    await env.SNAPSHOTS.put(r2Key, JSON.stringify(snapshot), {
      httpMetadata: { contentType: "application/json" },
    });
    await env.DB.prepare(
      `INSERT INTO sessions (id, user_id, title, slug, visibility, r2_key) VALUES (?, ?, ?, ?, 'private', ?)`,
    )
      .bind(sessionId, user.id, title, slug, r2Key)
      .run();
    await logSessionEvent(env.DB, sessionId, user.id, "created");
    const row = await getSessionRow(env.DB, sessionId);
    return respond({ session: row ? sessionListItem(row) : { id: sessionId, title, slug } }, 201);
  }

  const sessionMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)(\/.*)?$/);
  if (sessionMatch) {
    const sessionId = sessionMatch[1]!;
    const sub = sessionMatch[2] ?? "";

    if (sub === "/share-link" && request.method === "POST") {
      const user = await resolveAuthUser(request, env);
      if (!user) return respond({ error: "Sign in required." }, 401);
      const row = await getSessionRow(env.DB, sessionId);
      if (!assertSessionOwned(row, user.id)) return respond({ error: "Not found." }, 404);
      let token = row.share_token?.trim() ?? "";
      if (!token) {
        token = newId("shr");
        await env.DB.prepare(
          `UPDATE sessions SET share_token = ?, updated_at = datetime('now') WHERE id = ?`,
        )
          .bind(token, sessionId)
          .run();
      }
      await logSessionEvent(env.DB, sessionId, user.id, "share_enabled");
      return respond({ shareToken: token });
    }

    if (sub === "/publish-request" && request.method === "POST") {
      const user = await resolveAuthUser(request, env);
      if (!user) return respond({ error: "Sign in required." }, 401);
      const row = await getSessionRow(env.DB, sessionId);
      if (!assertSessionOwned(row, user.id)) return respond({ error: "Not found." }, 404);
      if (row.visibility === "published") {
        return respond({ error: "This session is already on the public hub." }, 409);
      }
      await env.DB.prepare(
        `UPDATE sessions SET visibility = 'pending', updated_at = datetime('now') WHERE id = ?`,
      )
        .bind(sessionId)
        .run();
      await logSessionEvent(env.DB, sessionId, user.id, "publish_requested");
      const updated = await getSessionRow(env.DB, sessionId);
      return respond({
        session: updated ? sessionListItem(updated) : undefined,
        message:
          "We received your request. Public hub listings are reviewed before they appear on the site.",
      });
    }

    if (sub === "/append" && request.method === "POST") {
      return respond(
        {
          error: "Incremental append is not enabled yet.",
          design: "docs/incremental-ingest-design.md",
          stub: true,
        },
        501,
      );
    }

    if (!sub && request.method === "GET") {
      const user = await resolveAuthUser(request, env);
      if (!user) return respond({ error: "Sign in required." }, 401);
      const row = await getSessionRow(env.DB, sessionId);
      if (!row || !canReadSnapshot(row, user.id)) return respond({ error: "Not found." }, 404);
      const obj = await env.SNAPSHOTS.get(row.r2_key);
      if (!obj) return respond({ error: "Snapshot missing." }, 404);
      const snapshot = await obj.json();
      return respond({
        session: sessionListItem(row),
        snapshot,
      });
    }

    if (!sub && request.method === "PATCH") {
      const user = await resolveAuthUser(request, env);
      if (!user) return respond({ error: "Sign in required." }, 401);
      const row = await getSessionRow(env.DB, sessionId);
      if (!assertSessionOwned(row, user.id)) return respond({ error: "Not found." }, 404);
      let body: { title?: string };
      try {
        body = (await request.json()) as { title?: string };
      } catch {
        return respond({ error: "Invalid JSON body." }, 400);
      }
      const title = body.title?.trim();
      if (!title) return respond({ error: "Title is required." }, 400);
      await env.DB.prepare(
        `UPDATE sessions SET title = ?, updated_at = datetime('now') WHERE id = ?`,
      )
        .bind(title.slice(0, 120), sessionId)
        .run();
      const updated = await getSessionRow(env.DB, sessionId);
      return respond({ session: updated ? sessionListItem(updated) : undefined });
    }

    if (!sub && request.method === "DELETE") {
      const user = await resolveAuthUser(request, env);
      if (!user) return respond({ error: "Sign in required." }, 401);
      const row = await getSessionRow(env.DB, sessionId);
      if (!assertSessionOwned(row, user.id)) return respond({ error: "Not found." }, 404);
      await env.DB.prepare(
        `UPDATE sessions SET deleted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
      )
        .bind(sessionId)
        .run();
      await logSessionEvent(env.DB, sessionId, user.id, "deleted");
      return respond({ ok: true });
    }
  }

  // --- Account GDPR ---
  if (url.pathname === "/api/account/export" && request.method === "GET") {
    const user = await resolveAuthUser(request, env);
    if (!user) return respond({ error: "Sign in required." }, 401);
    const rows = await listUserSessions(env.DB, user.id);
    const snapshots: { session: ReturnType<typeof sessionListItem>; snapshot: unknown }[] = [];
    for (const row of rows) {
      const obj = await env.SNAPSHOTS.get(row.r2_key);
      snapshots.push({
        session: sessionListItem(row),
        snapshot: obj ? await obj.json() : null,
      });
    }
    return respond({
      exportedAt: new Date().toISOString(),
      user: { id: user.id, email: user.email, createdAt: user.created_at },
      sessions: snapshots,
      knowledgeBases: await exportUserKnowledge(env, user.id),
    });
  }

  if (url.pathname === "/api/account" && request.method === "DELETE") {
    const user = await resolveAuthUser(request, env);
    if (!user) return respond({ error: "Sign in required." }, 401);
    const rows = await listUserSessions(env.DB, user.id);
    for (const row of rows) {
      await env.SNAPSHOTS.delete(row.r2_key);
    }
    await deleteUserKnowledge(env, user.id);
    await env.DB.prepare("DELETE FROM server_sessions WHERE user_id = ?").bind(user.id).run();
    await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id).run();
    await env.DB.prepare("DELETE FROM session_events WHERE user_id = ?").bind(user.id).run();
    await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user.id).run();
    return respond({ ok: true }, 200, { "set-cookie": clearSessionCookieHeader(true) });
  }

  const notFound = respond({ error: "Not found." }, 404);
  return origin ? withCors(notFound, origin) : notFound;
  },
};