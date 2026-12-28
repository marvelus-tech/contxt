#!/usr/bin/env node
/**
 * Header, title, slide, and footer share one content grid.
 * Footer links match the copyright size and sit in the center.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../..");
const API = "https://contxt-api.marvelus.workers.dev";

async function prep() {
  const smokeRoot = await mkdtemp(join(tmpdir(), "cntxt-grid-"));
  const cntxtRoot = join(smokeRoot, "cntxt");
  for (const [script, env] of [
    ["scripts/publish-landing-assets.mjs", { PAGES_CNTXT_DIR: cntxtRoot }],
    ["scripts/publish-app-assets.mjs", { PAGES_APP_DIR: join(cntxtRoot, "app") }],
    ["scripts/publish-record-assets.mjs", { PAGES_RECORD_DIR: join(cntxtRoot, "sessions/record") }],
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

function near(a, b, slack = 3) {
  return Math.abs(a - b) <= slack;
}

const smokeRoot = await prep();
const server = spawn("python3", ["-m", "http.server", "4196", "--bind", "127.0.0.1"], {
  cwd: smokeRoot,
  stdio: "ignore",
});

try {
  await new Promise((resolveWait) => setTimeout(resolveWait, 400));
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route(`${API}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/me") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ authenticated: true, user: { email: "review@example.com" } }),
      });
    }
    if (path === "/api/sessions/mixed") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          session: { id: "mixed", title: "Mixed research review" },
          snapshot: {
            pages: [{
              id: "apollo",
              title: "Apollo 11",
              currentClaim: "Apollo 11 landed on the Moon.",
              facts: [{ text: "Apollo 11 landed on the Moon.", sourceUrl: "https://en.wikipedia.org/wiki/Apollo_11" }],
            }],
          },
        }),
      });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await context.addInitScript((api) => {
    localStorage.setItem(`cntxt_session_bearer:${api}`, "test-token");
  }, API);

  const page = await context.newPage();
  await page.goto("http://127.0.0.1:4196/cntxt/app/session.html?id=mixed", { waitUntil: "domcontentloaded" });
  await page.locator(".topic-slide.is-active").waitFor({ timeout: 15000 });
  await page.waitForTimeout(400);

  const saved = await page.evaluate(() => {
    const box = (sel) => document.querySelector(sel).getBoundingClientRect();
    const brand = box(".cntxt-brand");
    const title = box("#session-title");
    const card = box(".topic-slide.is-active");
    const actions = document.querySelector(".insight-stage__head .transcript-launch");
    const foot = box(".cntxt-foot__copy");
    const nav = document.querySelector(".cntxt-foot__nav a");
    const copy = document.querySelector(".cntxt-foot__copy");
    const launch = document.querySelector(".transcript-launch");
    const footer = document.querySelector(".cntxt-foot");
    const a = footer.getBoundingClientRect();
    const b = launch.getBoundingClientRect();
    return {
      brandLeft: brand.left,
      titleLeft: title.left,
      cardLeft: card.left,
      cardRight: card.right,
      actionsRight: actions.getBoundingClientRect().right,
      cardWidth: card.width,
      stageWidth: document.querySelector(".insight-stage").getBoundingClientRect().width,
      footLeft: foot.left,
      navSize: getComputedStyle(nav).fontSize,
      copySize: getComputedStyle(copy).fontSize,
      navCenter: (nav.getBoundingClientRect().left + document.querySelector(".cntxt-foot__nav").getBoundingClientRect().right) / 2,
      viewCenter: window.innerWidth / 2,
      overlap: a.top < b.bottom && a.bottom > b.top && a.left < b.right && a.right > b.left,
      navLabels: [...document.querySelectorAll(".cntxt-top__nav a")].map((el) => el.textContent.trim()),
    };
  });

  assert.ok(near(saved.brandLeft, saved.titleLeft), `title ${saved.titleLeft} vs brand ${saved.brandLeft}`);
  assert.ok(near(saved.titleLeft, saved.cardLeft, 4), `card ${saved.cardLeft} vs title ${saved.titleLeft}`);
  assert.ok(near(saved.cardRight, saved.actionsRight, 4), `actions ${saved.actionsRight} vs card ${saved.cardRight}`);
  assert.ok(near(saved.cardWidth, saved.stageWidth, 4), `card width ${saved.cardWidth} vs stage ${saved.stageWidth}`);
  assert.equal(saved.navSize, saved.copySize);
  assert.ok(Math.abs(saved.viewCenter - 720) < 2);
  assert.equal(saved.overlap, false);
  assert.deepEqual(saved.navLabels, ["Sessions"]);
  const topicsClosed = await page.evaluate(() => {
    const btn = document.querySelector("#btn-browse");
    const panel = document.querySelector("#moments-panel");
    return {
      buttonVisible: Boolean(btn) && !btn.hidden && getComputedStyle(btn).display !== "none",
      panelDisplay: getComputedStyle(panel).display,
    };
  });
  assert.equal(topicsClosed.buttonVisible, true, "saved session should offer Topics");
  assert.equal(topicsClosed.panelDisplay, "none", "topics rail should stay closed until opened");
  await page.locator("#btn-browse").click();
  await page.waitForTimeout(200);
  const topicsOpen = await page.evaluate(() => {
    const panel = document.querySelector("#moments-panel").getBoundingClientRect();
    const slide = document.querySelector(".topic-slide.is-active").getBoundingClientRect();
    return {
      panelDisplay: getComputedStyle(document.querySelector("#moments-panel")).display,
      panelLeft: panel.left,
      slideRight: slide.right,
      panelWidth: panel.width,
    };
  });
  assert.equal(topicsOpen.panelDisplay, "flex", "opening Topics should show the rail");
  assert.ok(topicsOpen.panelWidth > 120, `topics rail width ${topicsOpen.panelWidth}`);
  assert.ok(topicsOpen.panelLeft >= topicsOpen.slideRight - 2, "topics rail should sit beside the slide");
  await page.locator("#btn-close-moments").click();
  const topicRows = await page.locator("#feed .moments-row").count();
  assert.ok(topicRows >= 1, "saved session topics list should include the session topics");
  await page.locator("#btn-transcript").click();
  await page.waitForTimeout(200);
  const transcriptClear = await page.evaluate(() => {
    const sheet = document.querySelector(".transcript-sheet__card")?.getBoundingClientRect();
    const slide = document.querySelector(".topic-slide.is-active")?.getBoundingClientRect();
    if (!sheet || !slide) return false;
    return sheet.right <= slide.left + 2;
  });
  assert.equal(transcriptClear, true, "open transcript should not cover the slide");
  await page.keyboard.press("Escape");

  await page.goto("http://127.0.0.1:4196/cntxt/", { waitUntil: "domcontentloaded" });
  const landing = await page.evaluate(() => {
    const copy = document.querySelector(".cntxt-foot__copy").getBoundingClientRect();
    const nav = document.querySelector(".cntxt-foot__nav a");
    return {
      copyCenter: (copy.left + copy.right) / 2,
      copyAlign: getComputedStyle(document.querySelector(".cntxt-foot__copy")).textAlign,
      gridJustify: getComputedStyle(document.querySelector(".cntxt-foot__grid")).justifyItems,
      viewCenter: window.innerWidth / 2,
      navSize: getComputedStyle(nav).fontSize,
      copySize: getComputedStyle(document.querySelector(".cntxt-foot__copy")).fontSize,
    };
  });
  assert.ok(Math.abs(landing.copyCenter - landing.viewCenter) <= 4, `landing footer center ${landing.copyCenter}`);
  assert.equal(landing.navSize, landing.copySize);
  assert.equal(landing.copyAlign, "center");

  for (const path of [
    "/cntxt/app/",
    "/cntxt/sessions/",
    "/cntxt/sessions/record/",
    "/cntxt/sessions/help/faq.html",
    "/cntxt/app/privacy.html",
  ]) {
    await page.goto(`http://127.0.0.1:4196${path}`, { waitUntil: "domcontentloaded" });
    const foot = await page.evaluate(() => {
      const copy = document.querySelector(".cntxt-foot__copy");
      const nav = document.querySelector(".cntxt-foot__nav a");
      const brand = document.querySelector(".cntxt-brand");
      const title = document.querySelector("h1");
      if (!copy || !nav || !brand) return { missing: true };
      const copyBox = copy.getBoundingClientRect();
      return {
        missing: false,
        copyCenter: (copyBox.left + copyBox.right) / 2,
        viewCenter: window.innerWidth / 2,
        navSize: getComputedStyle(nav).fontSize,
        copySize: getComputedStyle(copy).fontSize,
        copyAlign: getComputedStyle(copy).textAlign,
        brandLeft: brand.getBoundingClientRect().left,
        titleLeft: title ? title.getBoundingClientRect().left : null,
      };
    });
    assert.equal(foot.missing, false, `${path}: footer missing`);
    assert.ok(Math.abs(foot.copyCenter - foot.viewCenter) <= 6, `${path}: footer center ${foot.copyCenter}`);
    assert.equal(foot.navSize, foot.copySize, `${path}: footer link size ${foot.navSize} vs ${foot.copySize}`);
    assert.equal(foot.copyAlign, "center", `${path}: footer copy align`);
    if (path !== "/cntxt/app/" && foot.titleLeft != null) {
      assert.ok(near(foot.brandLeft, foot.titleLeft, 6), `${path}: title ${foot.titleLeft} vs brand ${foot.brandLeft}`);
    }
  }

  const redirect = await page.goto("http://127.0.0.1:4196/cntxt/app/sessions.html", { waitUntil: "domcontentloaded" });
  assert.match(page.url(), /\/sessions\/$/);

  await browser.close();
  console.log("grid and footer checks passed");
} finally {
  server.kill();
  await rm(smokeRoot, { recursive: true, force: true });
}
