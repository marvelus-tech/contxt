/**
 * Browser regression: SameSite=Lax API cookies are not sent on cross-site fetch;
 * bearer exchange after redirect keeps /api/me authenticated.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function ensurePlaywright(): void {
  const check = spawnSync("npx", ["playwright", "--version"], {
    cwd: root,
    encoding: "utf8",
  });
  if (check.status !== 0) {
    throw new Error(
      "Playwright is required for browser-cross-site-auth.test.ts. Run: npm i -D @playwright/test && npx playwright install chromium",
    );
  }
}

function startCrossSiteHarness() {
  const exchangeCodes = new Map<string, { token: string }>();
  let pagesPort = 0;
  let apiPort = 0;

  const api = createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${apiPort}`);
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-origin": `http://127.0.0.1:${pagesPort}`,
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type, authorization",
        "access-control-max-age": "86400",
      });
      res.end();
      return;
    }
    const cors = {
      "access-control-allow-origin": `http://127.0.0.1:${pagesPort}`,
      "access-control-allow-credentials": "true",
      vary: "Origin",
      "content-type": "application/json; charset=utf-8",
    };
    if (url.pathname === "/auth/set-lax-cookie" && req.method === "GET") {
      res.writeHead(200, {
        ...cors,
        "set-cookie": "cntxt_session=dummy.token; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=3600",
      });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (url.pathname === "/auth/session/exchange" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => {
        raw += c;
      });
      req.on("end", () => {
        const body = JSON.parse(raw || "{}") as { code?: string };
        const entry = body.code ? exchangeCodes.get(body.code) : undefined;
        if (!entry) {
          res.writeHead(400, cors);
          res.end(JSON.stringify({ error: "Invalid or expired code." }));
          return;
        }
        exchangeCodes.delete(body.code!);
        res.writeHead(200, cors);
        res.end(JSON.stringify({ ok: true, sessionToken: entry.token }));
      });
      return;
    }
    if (url.pathname === "/api/me" && req.method === "GET") {
      const cookie = req.headers.cookie ?? "";
      const auth = req.headers.authorization ?? "";
      const hasCookie = cookie.includes("cntxt_session=");
      const hasBearer = /^Bearer\s+valid\./i.test(auth);
      res.writeHead(200, cors);
      res.end(
        JSON.stringify({
          authenticated: hasBearer,
          hadCookie: hasCookie,
          via: hasBearer ? "bearer" : hasCookie ? "cookie" : "none",
        }),
      );
      return;
    }
    res.writeHead(404, cors);
    res.end(JSON.stringify({ error: "not found" }));
  });

  const pages = createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${pagesPort}`);
    if (url.pathname === "/") {
      const code = url.searchParams.get("cntxt_exchange");
      const html = `<!DOCTYPE html>
<html><body>
<script type="module">
const API = "http://127.0.0.1:${apiPort}";
const out = document.getElementById("out");
async function apiMe(opts = {}) {
  const res = await fetch(API + "/api/me", { ...opts, credentials: "omit" });
  return res.json();
}
async function setCookieOnApi() {
  await fetch(API + "/auth/set-lax-cookie", { credentials: "include" });
}
async function exchange(code) {
  const res = await fetch(API + "/auth/session/exchange", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code }),
    credentials: "omit",
  });
  const data = await res.json();
  if (data.sessionToken) {
    sessionStorage.setItem("cntxt_session_bearer:" + API, data.sessionToken);
  }
  return data;
}
async function meWithBearer() {
  const token = sessionStorage.getItem("cntxt_session_bearer:" + API);
  return apiMe({ headers: { authorization: "Bearer " + token } });
}
window.__cntxtTest = {
  setCookieOnApi,
  apiMeWithCredentials: () => apiMe({ credentials: "include" }),
  exchange,
  meWithBearer,
  bootstrap: async () => {
    const params = new URLSearchParams(location.search);
    const c = params.get("cntxt_exchange");
    if (c) {
      history.replaceState(null, "", "/");
      await exchange(c);
    }
  },
};
await window.__cntxtTest.bootstrap();
out.textContent = "ready";
</script>
<p id="out">loading</p>
</body></html>`;
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
      if (code) exchangeCodes.set(code, { token: "valid.signed-session" });
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  return new Promise<{
    apiBase: string;
    pagesBase: string;
    close: () => Promise<void>;
  }>((resolvePromise) => {
    api.listen(0, "127.0.0.1", () => {
      apiPort = (api.address() as { port: number }).port;
      pages.listen(0, "127.0.0.1", () => {
        pagesPort = (pages.address() as { port: number }).port;
        resolvePromise({
          apiBase: `http://127.0.0.1:${apiPort}`,
          pagesBase: `http://127.0.0.1:${pagesPort}`,
          close: async () => {
            await new Promise<void>((r) => pages.close(() => r()));
            await new Promise<void>((r) => api.close(() => r()));
          },
        });
      });
    });
  });
}

test("cross-site fetch does not send Lax cookie; exchange bearer works", { timeout: 120_000 }, async () => {
  ensurePlaywright();
  const { chromium } = await import("@playwright/test");
  const harness = await startCrossSiteHarness();
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    await page.goto(harness.pagesBase + "/");
    await page.waitForFunction(() => document.getElementById("out")?.textContent === "ready");

    await page.evaluate(async () => {
      await (window as unknown as { __cntxtTest: { setCookieOnApi: () => Promise<void> } }).__cntxtTest.setCookieOnApi();
    });
    const withCreds = await page.evaluate(async () =>
      (window as unknown as { __cntxtTest: { apiMeWithCredentials: () => Promise<{ authenticated: boolean; hadCookie: boolean }> } }).__cntxtTest.apiMeWithCredentials(),
    );
    assert.equal(withCreds.hadCookie, false, "cross-site fetch must not include API cookie");
    assert.equal(withCreds.authenticated, false);

    await page.goto(`${harness.pagesBase}/?cntxt_exchange=test-code-one-time`);
    await page.waitForFunction(() => document.getElementById("out")?.textContent === "ready");

    const afterExchange = await page.evaluate(async () =>
      (window as unknown as { __cntxtTest: { meWithBearer: () => Promise<{ authenticated: boolean; via: string }> } }).__cntxtTest.meWithBearer(),
    );
    assert.equal(afterExchange.authenticated, true);
    assert.equal(afterExchange.via, "bearer");
  } finally {
    await browser.close();
    await harness.close();
  }
});