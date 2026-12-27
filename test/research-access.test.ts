import assert from "node:assert/strict";
import test from "node:test";
import { allowedOrigins } from "../pipeline/api/cors.js";
import {
  assertResearchAccess,
  RESEARCH_LIMITS,
} from "../pipeline/api/research-access.js";
import { createMemoryRateLimiter } from "../pipeline/api/rate-limit.js";
import type { UserRow } from "../pipeline/api/types.js";

const allowed = allowedOrigins("https://marvelus-tech.github.io");
const user: UserRow = {
  id: "usr_test",
  email: "test@example.com",
  google_sub: null,
  created_at: "2026-01-01T00:00:00Z",
};

test("research access rejects disallowed browser origin", () => {
  const req = new Request("https://api.example.com/api/research", {
    method: "POST",
    headers: {
      origin: "https://evil.example",
      "content-type": "application/json",
    },
  });
  const result = assertResearchAccess(req, allowed, user);
  assert.equal(result.ok, false);
  if (result.ok) throw new Error("expected denial");
  assert.equal(result.status, 403);
  assert.match(result.error, /Origin/i);
});

test("research access requires signed-in user", () => {
  const req = new Request("https://api.example.com/api/research", {
    method: "POST",
    headers: {
      origin: "https://marvelus-tech.github.io",
      "content-type": "application/json",
    },
  });
  const result = assertResearchAccess(req, allowed, null);
  assert.equal(result.ok, false);
  if (result.ok) throw new Error("expected denial");
  assert.equal(result.status, 401);
  assert.match(result.error, /Sign in/i);
});

test("research access allows allowlisted origin with user", () => {
  const req = new Request("https://api.example.com/api/research", {
    method: "POST",
    headers: {
      origin: "https://marvelus-tech.github.io",
      "content-type": "application/json",
    },
  });
  const result = assertResearchAccess(req, allowed, user);
  assert.equal(result.ok, true);
  if (!result.ok) throw new Error("expected allow");
  assert.equal(result.user.id, user.id);
});

test("research rate limiter keys by user id not client ip", () => {
  const limiter = createMemoryRateLimiter(
    RESEARCH_LIMITS.maxHits,
    RESEARCH_LIMITS.windowMs,
  );
  const now = 1_700_000_000_000;
  for (let i = 0; i < RESEARCH_LIMITS.maxHits; i += 1) {
    assert.equal(limiter.allow("research:usr_a", now + i).allowed, true);
  }
  assert.equal(limiter.allow("research:usr_a", now + 99).allowed, false);
  assert.equal(limiter.allow("research:usr_b", now + 99).allowed, true);
});