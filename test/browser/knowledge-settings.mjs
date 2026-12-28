#!/usr/bin/env node
/**
 * Account Settings holds Knowledge. Desktop and mobile share this check.
 * The account menu opens Settings. There is no top-level Knowledge tab.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../..");
const API = "https://contxt-api.marvelus.workers.dev";
const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844 },
  { name: "desktop", width: 1440, height: 900 },
];

async function prep() {
  const smokeRoot = await mkdtemp(join(tmpdir(), "cntxt-knowledge-settings-"));
  const cntxtRoot = join(smokeRoot, "cntxt");
  for (const [script, env] of [
    ["scripts/publish-landing-assets.mjs", { PAGES_CNTXT_DIR: cntxtRoot }],
    ["scripts/publish-app-assets.mjs", { PAGES_APP_DIR: join(cntxtRoot, "app") }],
    ["scripts/publish-sessions-hub.mjs", { PAGES_SESSIONS_DIR: join(cntxtRoot, "sessions") }],
  ]) {
    const run = spawnSync("node", [join(root, script)], {
      env: { ...process.env, ...env },
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);
  }
  return smokeRoot;
}

const smokeRoot = await prep();
const server = spawn("python3", ["-m", "http.server", "4197", "--bind", "127.0.0.1"], {
  cwd: smokeRoot,
  stdio: "ignore",
});

try {
  await new Promise((resolveWait) => setTimeout(resolveWait, 400));
  const browser = await chromium.launch({ headless: true });
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport });
    await context.route(`${API}/**`, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/me") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ authenticated: true, user: { email: "review@example.com", id: "usr_review" } }),
        });
      }
      if (path === "/api/knowledge-bases") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            knowledgeBases: [{ id: "knb_1", name: "Liberty Mutual", sourceCount: 1, readyCount: 1, updatedAt: "2026-12-28 09:00:00" }],
          }),
        });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    await context.addInitScript((api) => {
      localStorage.setItem(`cntxt_session_bearer:${api}`, "test-token");
    }, API);

    const page = await context.newPage();
    await page.goto("http://127.0.0.1:4197/cntxt/sessions/", { waitUntil: "domcontentloaded" });
    await page.locator(".account-menu__trigger").waitFor({ timeout: 15000 });
    const navLabels = await page.locator(".cntxt-top__nav a, .cntxt-nav-mobile a").allTextContents();
    assert.equal(navLabels.some((label) => /^Knowledge$/i.test(label.trim())), false, `${viewport.name} has a Knowledge tab`);
    await page.locator(".account-menu__trigger").click();
    const settings = page.locator('.account-menu__panel a[role="menuitem"]', { hasText: "Settings" });
    await settings.waitFor({ timeout: 5000 });
    await settings.click();
    await page.locator("#knowledge-heading").waitFor({ timeout: 10000 });
    assert.match(page.url(), /settings\.html/);
    await page.locator(".knowledge-card__title").waitFor({ timeout: 10000 });
    assert.equal(await page.locator(".knowledge-card__title").innerText(), "Liberty Mutual");
    assert.equal(await page.locator("#create-heading").innerText(), "New knowledge base");
    assert.equal(/live session/i.test(await page.locator("body").innerText()), false);
    const formBox = await page.locator("#create-form").boundingBox();
    const cardBox = await page.locator(".knowledge-card").boundingBox();
    assert.ok(formBox && cardBox, `${viewport.name} missing card or form`);
    assert.ok(Math.abs(formBox.width - cardBox.width) <= 2, `${viewport.name} card width ${cardBox.width} form ${formBox.width}`);
    const dateBox = await page.locator(".knowledge-card__meta time").boundingBox();
    assert.ok(dateBox && dateBox.height < 28, `${viewport.name} date wrapped`);

    await page.goto("http://127.0.0.1:4197/cntxt/app/knowledge.html", { waitUntil: "domcontentloaded" });
    await page.locator("#kb-list .knowledge-card__title").waitFor({ timeout: 10000 });
    assert.equal(await page.locator("h1").innerText(), "Knowledge");
    assert.equal(/live session/i.test(await page.locator("body").innerText()), false);
    await context.close();
  }
  await browser.close();
  console.log("knowledge-settings: ok");
} finally {
  server.kill("SIGTERM");
  await rm(smokeRoot, { recursive: true, force: true });
}
