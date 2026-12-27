import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";

test("friendlyApiError maps network TypeError to retryable copy", async () => {
  const { friendlyApiError } = await import(resolve("web/api-friendly.js"));
  const msg = friendlyApiError(new TypeError("Failed to fetch"));
  assert.match(msg, /Could not reach the account service/i);
  assert.doesNotMatch(msg, /Failed to fetch/i);
});