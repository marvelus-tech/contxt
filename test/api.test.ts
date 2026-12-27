import assert from "node:assert/strict";
import test from "node:test";
import { pickAllowedOrigin, allowedOrigins } from "../pipeline/api/cors.js";
import {
  signSessionPayload,
  verifySessionCookie,
  parseCookieHeader,
} from "../pipeline/api/cookies.js";
import { googleAuthStartUrl } from "../pipeline/api/google-oauth.js";
import {
  appendExchangeToPagesUrl,
  AUTH_EXCHANGE_QUERY_PARAM,
  hashAuthExchangeCode,
  isExpiredIsoTimestamp,
  parseBearerSessionToken,
} from "../pipeline/api/auth-exchange.js";
import { hashMagicToken, createMagicRawToken, magicVerifyUrl } from "../pipeline/api/magic-link.js";
import { sanitizeReturnPath } from "../pipeline/api/return-path.js";
import { createMemoryRateLimiter, MAGIC_LINK_LIMITS } from "../pipeline/api/rate-limit.js";
import {
  assertSessionOwned,
  canReadSnapshot,
} from "../pipeline/api/session-policy.js";
import { assertResearchAccess } from "../pipeline/api/research-access.js";
import { slugifyTitle, uniqueSlug } from "../pipeline/api/slug.js";
import type { SessionRow } from "../pipeline/api/types.js";

test("POST /api/research policy matches session gate (401 without cookie)", () => {
  const allowed = allowedOrigins("");
  const req = new Request("https://api.example.com/api/research", {
    method: "POST",
    headers: {
      origin: "https://marvelus-tech.github.io",
      "content-type": "application/json",
    },
    body: JSON.stringify({ text: "A long enough claim for research." }),
  });
  const denied = assertResearchAccess(req, allowed, null);
  assert.equal(denied.ok, false);
  if (denied.ok) throw new Error("expected 401");
  assert.equal(denied.status, 401);
});

test("CORS allows GitHub Pages origin", () => {
  const allowed = allowedOrigins("");
  const req = new Request("https://x/", {
    headers: { origin: "https://marvelus-tech.github.io" },
  });
  assert.equal(pickAllowedOrigin(req, allowed), "https://marvelus-tech.github.io");
});

test("session cookie roundtrip", () => {
  const secret = "test-secret-at-least-32-chars-long";
  const token = signSessionPayload(
    { sid: "ssn_abc", uid: "usr_abc", exp: Math.floor(Date.now() / 1000) + 3600 },
    secret,
  );
  const parsed = verifySessionCookie(token, secret);
  assert.ok(parsed);
  assert.equal(parsed!.uid, "usr_abc");
  assert.equal(verifySessionCookie(token, "wrong"), null);
});

test("parseCookieHeader reads cntxt_session", () => {
  const v = parseCookieHeader("foo=1; cntxt_session=abc.def", "cntxt_session");
  assert.equal(v, "abc.def");
});

test("magic token hash is stable", () => {
  const raw = createMagicRawToken();
  assert.equal(hashMagicToken(raw), hashMagicToken(raw));
});

test("magic verify url appends return when provided", () => {
  const base = "https://api.example.com";
  const plain = magicVerifyUrl(base, "tok");
  assert.match(plain, /\/auth\/magic\/verify\?token=tok$/);
  const withReturn = magicVerifyUrl(base, "tok", "/cntxt/sessions/record/?name=hi");
  const u = new URL(withReturn);
  assert.equal(u.searchParams.get("token"), "tok");
  assert.equal(u.searchParams.get("return"), "/cntxt/sessions/record/?name=hi");
});

test("sanitizeReturnPath blocks open redirects", () => {
  assert.equal(sanitizeReturnPath("/cntxt/sessions/"), "/cntxt/sessions/");
  assert.equal(sanitizeReturnPath("https://evil.test/cntxt/x"), "/cntxt/sessions/");
  assert.equal(sanitizeReturnPath("/app/"), "/cntxt/sessions/");
});

test("magic link rate limiter blocks overflow", () => {
  const limiter = createMemoryRateLimiter(2, MAGIC_LINK_LIMITS.windowMs);
  const now = 1_000_000;
  assert.equal(limiter.allow("a", now).allowed, true);
  assert.equal(limiter.allow("a", now + 1).allowed, true);
  assert.equal(limiter.allow("a", now + 2).allowed, false);
});

test("session ownership policy", () => {
  const row: SessionRow = {
    id: "ses_1",
    user_id: "usr_1",
    title: "t",
    slug: "t",
    visibility: "private",
    r2_key: "k",
    share_token: null,
    created_at: "",
    updated_at: "",
    deleted_at: null,
  };
  assert.equal(assertSessionOwned(row, "usr_1"), true);
  assert.equal(assertSessionOwned(row, "usr_2"), false);
  assert.equal(canReadSnapshot(row, "usr_1"), true);
  row.deleted_at = "x";
  assert.equal(canReadSnapshot(row, "usr_1"), false);
});

test("slugify and uniqueSlug", () => {
  assert.equal(slugifyTitle("Hello World!"), "hello-world");
  const seen = new Set(["hello-world"]);
  assert.equal(uniqueSlug("hello-world", seen), "hello-world-2");
});

test("auth exchange url carries one-time code query param", () => {
  const dest = appendExchangeToPagesUrl(
    "https://marvelus-tech.github.io/cntxt/sessions/?x=1",
    "abc",
  );
  const u = new URL(dest);
  assert.equal(u.searchParams.get(AUTH_EXCHANGE_QUERY_PARAM), "abc");
  assert.equal(u.searchParams.get("x"), "1");
});

test("parseBearerSessionToken reads Authorization header", () => {
  assert.equal(parseBearerSessionToken("Bearer tok.en"), "tok.en");
  assert.equal(parseBearerSessionToken("bearer x"), "x");
  assert.equal(parseBearerSessionToken(""), null);
});

test("hybrid live researcher does not use cross-site cookies", async () => {
  const { readFile } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const src = await readFile(resolve("pipeline/api/hybrid-researcher.ts"), "utf8");
  assert.match(src, /credentials: "omit"/);
});

test("isExpiredIsoTimestamp compares ISO strings reliably", () => {
  const future = new Date(Date.now() + 60_000).toISOString();
  const past = new Date(Date.now() - 60_000).toISOString();
  assert.equal(isExpiredIsoTimestamp(future), false);
  assert.equal(isExpiredIsoTimestamp(past), true);
});

test("auth exchange code hash is stable", () => {
  assert.equal(hashAuthExchangeCode("raw"), hashAuthExchangeCode("raw"));
});

test("google auth start url contains client and redirect", () => {
  const url = new URL(
    googleAuthStartUrl("cid", "https://api.example.com/cb", "state123"),
  );
  assert.equal(url.searchParams.get("client_id"), "cid");
  assert.equal(url.searchParams.get("redirect_uri"), "https://api.example.com/cb");
  assert.equal(url.searchParams.get("state"), "state123");
});