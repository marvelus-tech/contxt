#!/usr/bin/env node
/**
 * Recording Moments tab must show the Moments panel, then Transcript must restore the transcript.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../..");
const API = "https://contxt-api.marvelus.workers.dev";

async function prepPublishedTree() {
  const smokeRoot = await mkdtemp(join(tmpdir(), "cntxt-moments-"));
  const cntxtRoot = join(smokeRoot, "cntxt");
  const recordDir = join(cntxtRoot, "sessions/record");
  const appDir = join(cntxtRoot, "app");
  for (const [script, env] of [
    ["scripts/publish-app-assets.mjs", { PAGES_APP_DIR: appDir }],
    ["scripts/publish-record-assets.mjs", { PAGES_RECORD_DIR: recordDir }],
  ]) {
    const run = spawnSync("node", [join(root, script)], {
      env: { ...process.env, ...env },
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);
  }
  const micPath = join(recordDir, "mic-config.json");
  const mic = JSON.parse(await readFile(micPath, "utf8"));
  mic.tokenUrl = "https://example.test/token";
  await writeFile(micPath, `${JSON.stringify(mic, null, 2)}\n`);
  return {
    smokeRoot,
    url: "http://127.0.0.1:4174/cntxt/sessions/record/index.html",
  };
}

async function panelState(page) {
  return page.evaluate(() => {
    const panel = document.getElementById("moments-panel");
    const transcript = document.getElementById("cntxt-transcript-sheet");
    const rail = document.getElementById("record-rail");
    const visible = (el) => {
      if (!el) return false;
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" && rect.height > 8 && rect.width > 8;
    };
    return {
      railClass: rail?.className ?? "",
      momentsVisible: visible(panel),
      transcriptVisible: visible(transcript),
      expanded: document.getElementById("btn-timeline")?.getAttribute("aria-expanded"),
    };
  });
}

async function checkViewport(browser, url, viewport) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await page.route(`${API}/**`, async (route) => {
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
  await page.addInitScript((api) => {
    localStorage.setItem(`cntxt_session_bearer:${api}`, "test-token");
    localStorage.setItem("cntxt_record_coach_dismissed_v1", "1");
  }, API);
  await page.goto(url, { waitUntil: "networkidle", timeout: 20_000 });
  await page.waitForSelector("#btn-timeline", { timeout: 10_000 });

  const initial = await panelState(page);
  assert.equal(initial.transcriptVisible, false, `${viewport.width}: transcript should start hidden`);

  await page.click("#btn-timeline");
  await page.waitForTimeout(80);
  const opened = await panelState(page);
  assert.equal(opened.expanded, "true", `${viewport.width}: Moments aria-expanded`);
  assert.match(opened.railClass, /\bis-moments\b/, `${viewport.width}: rail missing is-moments`);
  assert.equal(opened.momentsVisible, true, `${viewport.width}: Moments panel is not visible`);
  assert.equal(opened.transcriptVisible, false, `${viewport.width}: transcript stayed hidden`);

  await page.click("#btn-close-moments");
  await page.waitForTimeout(80);
  await page.click("#btn-transcript");
  await page.waitForTimeout(80);
  const transcriptOpen = await panelState(page);
  assert.equal(transcriptOpen.transcriptVisible, true, `${viewport.width}: Transcript panel is not visible`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(80);
  const transcriptClosed = await panelState(page);
  assert.equal(transcriptClosed.transcriptVisible, false, `${viewport.width}: Escape did not close transcript`);
  await context.close();
}

async function main() {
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
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ]) {
      await checkViewport(browser, url, viewport);
    }
    console.log("record-moments-panel: ok");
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
