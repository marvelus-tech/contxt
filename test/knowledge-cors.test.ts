import assert from "node:assert/strict";
import test from "node:test";

const API = process.env.CNTXT_API_URL ?? "http://127.0.0.1:8787";

test("CORS preflight from GitHub Pages allows PUT session prefs", async (t) => {
  let response: Response;
  try {
    response = await fetch(`${API}/api/knowledge/session`, {
      method: "OPTIONS",
      headers: {
        origin: "https://marvelus-tech.github.io",
        "access-control-request-method": "PUT",
        "access-control-request-headers": "content-type, authorization",
      },
    });
  } catch {
    t.skip("local API is not running");
    return;
  }
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://marvelus-tech.github.io");
  assert.match(response.headers.get("access-control-allow-methods") ?? "", /\bPUT\b/);
});
