#!/usr/bin/env node
/**
 * Real Chromium check: detached window.fetch throws; bound pipeline fetch reaches Wikipedia.
 */
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const playDir = join(root, "web/play");

function contentType(path) {
  if (path.endsWith(".html")) return "text/html; charset=utf-8";
  if (path.endsWith(".js")) return "text/javascript; charset=utf-8";
  return "application/octet-stream";
}

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const path = req.url?.split("?")[0] ?? "/";
      const safe = path.replace(/\.\./g, "");
      const file = safe === "/" ? "/bind-fetch-test.html" : safe;
      import("node:fs/promises")
        .then((fs) => fs.readFile(join(playDir, file)))
        .then((body) => {
          res.writeHead(200, { "content-type": contentType(file) });
          res.end(body);
        })
        .catch(() => {
          res.writeHead(404);
          res.end("not found");
        });
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function main() {
  const { server, baseUrl } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(`${baseUrl}/bind-fetch-test.html`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => globalThis.__bindFetchTest, null, { timeout: 60_000 });
    const result = await page.evaluate(() => globalThis.__bindFetchTest);
    assert.ok(!result.error, result.error ?? "page script failed");
    assert.match(String(result.unboundError), /Illegal invocation/i);
    assert.equal(result.boundText, "bound-ok");
    assert.ok(result.wikiCalls >= 1, `expected Wikipedia fetch, got ${result.wikiCalls}`);
    assert.ok(result.pages >= 1, `expected insight page, got ${result.pages}`);
    const shotDir = process.env.PLAYWRIGHT_SCREENSHOT_DIR?.trim();
    if (shotDir) {
      const { mkdir } = await import("node:fs/promises");
      await mkdir(shotDir, { recursive: true });
      await page.screenshot({
        path: join(shotDir, "bind-fetch-playwright.png"),
        fullPage: true,
      });
    } else {
      await page.screenshot({
        path: join(os.tmpdir(), `cntxt-bind-fetch-${process.pid}.png`),
        fullPage: true,
      }).catch(() => {});
    }
    console.log("browser-fetch-playwright: ok");
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});