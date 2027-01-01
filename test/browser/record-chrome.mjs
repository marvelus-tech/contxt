#!/usr/bin/env node
/**
 * Recording chrome: the bottom tray is the only place that shows recording state.
 * Desktop and mobile share this check.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../..");
const API = "https://contxt-api.marvelus.workers.dev";
const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844 },
  { name: "narrow", width: 320, height: 700 },
  { name: "desktop", width: 1440, height: 900 },
];

async function prepPublishedTree() {
  const smokeRoot = await mkdtemp(join(tmpdir(), "cntxt-chrome-"));
  const cntxtRoot = join(smokeRoot, "cntxt");
  const recordDir = join(cntxtRoot, "sessions/record");
  for (const [script, env] of [
    ["scripts/publish-app-assets.mjs", { PAGES_APP_DIR: join(cntxtRoot, "app") }],
    ["scripts/publish-record-assets.mjs", { PAGES_RECORD_DIR: recordDir }],
  ]) {
    const run = spawnSync("node", [join(root, script)], {
      env: { ...process.env, ...env },
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);
  }
  await writeFile(
    join(recordDir, "mic-config.json"),
    JSON.stringify({ tokenUrl: "https://example.com/api/mic/token" }),
  );
  return {
    smokeRoot,
    url: "http://127.0.0.1:4174/cntxt/sessions/record/index.html",
  };
}

function looksLikeButton(style) {
  const radius = Number.parseFloat(style.borderRadius) || 0;
  const bordered = style.borderTopWidth !== "0px" && style.borderTopStyle !== "none";
  const filled = style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent";
  return style.cursor === "pointer" || radius >= 8 || bordered || filled;
}

async function readChrome(page) {
  return page.evaluate(() => {
    const visible = (el) => {
      if (!el || el.hidden) return false;
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" && style.clip === "auto" && box.width > 0 && box.height > 0;
    };
    const styleOf = (el) => {
      if (!el) return null;
      const style = getComputedStyle(el);
      return {
        cursor: style.cursor,
        borderRadius: style.borderRadius,
        borderTopWidth: style.borderTopWidth,
        borderTopStyle: style.borderTopStyle,
        backgroundColor: style.backgroundColor,
      };
    };
    const brand = document.querySelector(".cntxt-brand");
    const phase = document.getElementById("record-timer-phase");
    const dockStatus = document.getElementById("record-dock-status");
    const micStatus = document.getElementById("mic-status");
    return {
      headerCta: Boolean(document.querySelector(".cntxt-top__end [data-cntxt-record]")),
      liveChip: visible(document.getElementById("live-chip")),
      title: document.getElementById("session-title")?.textContent?.trim() ?? "",
      metaVisible: visible(document.getElementById("session-meta")),
      brandText: brand?.textContent?.replace(/\s+/g, " ").trim() ?? "",
      brandFont: brand ? getComputedStyle(brand).fontSize : "",
      recordButton: Boolean(document.getElementById("btn-mic")),
      recordLabel: document.getElementById("btn-mic")?.getAttribute("aria-label") ?? "",
      phaseText: phase && !phase.hidden ? phase.textContent?.trim() ?? "" : "",
      phaseStyle: styleOf(phase),
      dockStatus: dockStatus && !dockStatus.hidden ? dockStatus.textContent?.trim() ?? "" : "",
      dockStatusStyle: styleOf(dockStatus),
      errorVisible: visible(micStatus) && micStatus.classList.contains("is-bad"),
      errorText: micStatus?.textContent?.trim() ?? "",
      errorStyle: styleOf(micStatus),
      pauseVisible: visible(document.getElementById("btn-record-pause")),
      stopVisible: visible(document.getElementById("btn-record-stop")),
      saveVisible: visible(document.getElementById("btn-save-account")),
    };
  });
}

async function setPhase(page, phase) {
  await page.evaluate((next) => {
    window.dispatchEvent(new CustomEvent("cntxt-record-phase", { detail: next }));
    document.getElementById("record-coach")?.setAttribute("hidden", "");
  }, phase);
}

async function checkViewport(browser, url, viewport) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    colorScheme: "light",
  });
  await context.route(`${API}/**`, async (route) => {
    if (route.request().url().includes("/api/me")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ authenticated: true, user: { email: "review@example.com" } }),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await context.addInitScript((api) => {
    localStorage.setItem(`cntxt_session_bearer:${api}`, "test-token");
  }, API);
  const page = await context.newPage();
  await page.goto(url, { waitUntil: "networkidle", timeout: 20_000 });
  await page.waitForSelector("#account-chip:not([hidden])", { timeout: 10_000 });

  const idle = await readChrome(page);
  assert.equal(idle.headerCta, false, `${viewport.name}: header recording control is still present`);
  assert.equal(idle.liveChip, false, `${viewport.name}: Live label is visible`);
  assert.equal(idle.title, "Session", `${viewport.name}: heading is ${idle.title}`);
  assert.equal(idle.metaVisible, false, `${viewport.name}: session status is visible above the tray`);
  assert.equal(idle.recordButton, true, `${viewport.name}: bottom Record control is missing`);
  assert.match(idle.recordLabel, /Start recording/, `${viewport.name}: bottom control cannot start recording`);
  assert.match(idle.brandText, /CNTXT/, `${viewport.name}: CNTXT wordmark is missing`);
  assert.notEqual(idle.brandFont, "0px", `${viewport.name}: CNTXT wordmark is hidden`);

  await setPhase(page, "live");
  const live = await readChrome(page);
  assert.equal(live.headerCta, false, `${viewport.name} live: header recording control returned`);
  assert.equal(live.liveChip, false, `${viewport.name} live: Live label returned`);
  assert.equal(live.pauseVisible, true, `${viewport.name} live: Pause is missing`);
  assert.equal(live.stopVisible, true, `${viewport.name} live: Stop is missing`);
  assert.equal(live.phaseText, "", `${viewport.name} live: tray repeats a recording label`);

  await setPhase(page, "paused");
  const paused = await readChrome(page);
  assert.equal(paused.phaseText, "Paused", `${viewport.name}: paused state is not in the tray`);
  assert.equal(looksLikeButton(paused.phaseStyle), false, `${viewport.name}: paused status looks like a button`);
  assert.equal(paused.headerCta, false, `${viewport.name} paused: header recording control returned`);

  await setPhase(page, "reconnecting");
  const reconnecting = await readChrome(page);
  assert.equal(reconnecting.phaseText, "Reconnecting…", `${viewport.name}: reconnecting state is not in the tray`);
  assert.equal(looksLikeButton(reconnecting.phaseStyle), false, `${viewport.name}: reconnecting status looks like a button`);

  await setPhase(page, "denied");
  const failed = await readChrome(page);
  assert.equal(failed.errorVisible, true, `${viewport.name}: error state is not visible in the tray`);
  assert.match(failed.errorText, /Recording stopped|Microphone/, `${viewport.name}: error copy is ${failed.errorText}`);
  assert.equal(looksLikeButton(failed.errorStyle), false, `${viewport.name}: error status looks like a button`);
  assert.equal(failed.recordButton, true, `${viewport.name}: Record control disappeared after an error`);

  await setPhase(page, "stopped");
  const stopped = await readChrome(page);
  assert.match(stopped.dockStatus, /Session complete/, `${viewport.name}: stopped state is not in the tray`);
  assert.equal(looksLikeButton(stopped.dockStatusStyle), false, `${viewport.name}: stopped status looks like a button`);
  assert.equal(stopped.saveVisible, true, `${viewport.name}: save control is missing after stop`);

  await context.close();
}

async function main() {
  const sessions = await readFile(join(root, "web/sessions/index.html"), "utf8");
  assert.match(sessions, /data-cntxt-record/, "Sessions page lost the Record control that starts a session");
  const recordHtml = await readFile(join(root, "web/record/index.html"), "utf8");
  assert.doesNotMatch(recordHtml, /Live session/);
  assert.match(recordHtml, />Session</);

  const { smokeRoot, url } = await prepPublishedTree();
  const server = spawn("python3", ["-m", "http.server", "4174", "--bind", "127.0.0.1"], {
    cwd: smokeRoot,
    detached: true,
    stdio: "ignore",
  });
  server.unref();
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch();
  try {
    for (const viewport of VIEWPORTS) {
      await checkViewport(browser, url, viewport);
    }
    console.log("record-chrome: ok");
  } finally {
    await browser.close();
    try {
      process.kill(-server.pid);
    } catch {
      /* ignore */
    }
    await rm(smokeRoot, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (err) {
  console.error(err);
  process.exit(1);
}
