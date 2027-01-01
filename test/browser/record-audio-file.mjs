#!/usr/bin/env node
/**
 * Record page offers audio-file playback on desktop and mobile, and the tray
 * does not cover the active slide title.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../..");
const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844 },
  { name: "desktop", width: 1440, height: 900 },
];

async function prep() {
  const smokeRoot = await mkdtemp(join(tmpdir(), "cntxt-audio-"));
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
  await writeFile(join(recordDir, "mic-config.json"), JSON.stringify({ tokenUrl: "https://example.com/api/mic/token" }));
  return { smokeRoot, url: "http://127.0.0.1:4175/cntxt/sessions/record/index.html" };
}

async function main() {
  const { smokeRoot, url } = await prep();
  const server = spawn("python3", ["-m", "http.server", "4175", "--bind", "127.0.0.1"], {
    cwd: smokeRoot,
    detached: true,
    stdio: "ignore",
  });
  server.unref();
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch();
  try {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      await page.addInitScript(() => {
        localStorage.setItem("cntxt_session_bearer:https://contxt-api.marvelus.workers.dev", "test-token");
      });
      await page.route("https://contxt-api.marvelus.workers.dev/**", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ authenticated: true, user: { id: "u1", email: "demo@example.com" }, knowledgeBases: [] }),
        }),
      );
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.evaluate(() => {
        document.getElementById("record-coach")?.removeAttribute("hidden");
      });
      const coach = await page.locator("#record-coach-heading").innerText();
      assert.equal(coach, "Start talking", `${viewport.name}: coach heading`);
      const body = await page.locator(".record-coach__body").innerText();
      assert.match(body, /Relevant context appears here/);
      assert.doesNotMatch(body, /Wikipedia|[—–]/);
      const play = page.locator("#btn-play-audio");
      assert.equal(await play.isVisible(), true, `${viewport.name}: Play an audio file is visible`);
      assert.equal(await play.innerText(), "Play an audio file");
      const accept = await page.locator("#audio-file").getAttribute("accept");
      assert.match(accept ?? "", /\.mp3/);
      assert.match(accept ?? "", /\.wav/);
      assert.match(accept ?? "", /\.m4a/);
      assert.match(accept ?? "", /\.opus/);

      await page.evaluate(() => {
        window.dispatchEvent(new CustomEvent("cntxt-record-phase", { detail: "live" }));
        document.querySelector(".record-dock")?.classList.add("is-metering", "is-live", "is-transport");
        const deck = document.getElementById("topic-detail");
        if (deck) {
          deck.innerHTML = `<article class="topic-slide is-active"><div class="topic-slide__frame slide-layout"><div class="topic-slide__body"><h3 class="topic-slide__title">Water backup coverage</h3><p class="topic-slide__insight">Homeowners insurance can cover sudden water damage from a burst pipe.</p></div></div></article>`;
        }
      });
      await page.waitForSelector(".topic-slide__title");
      const overlap = await page.evaluate(() => {
        const title = document.querySelector(".topic-slide__title");
        const dock = document.querySelector(".record-dock");
        if (!title || !dock) return { missing: true };
        const a = title.getBoundingClientRect();
        const b = dock.getBoundingClientRect();
        return { missing: false, titleBottom: a.bottom, dockTop: b.top, overlap: a.bottom > b.top + 1 && a.top < b.bottom };
      });
      assert.equal(overlap.missing, false, `${viewport.name}: slide or dock missing`);
      assert.equal(overlap.overlap, false, `${viewport.name}: tray covers the slide title (${overlap.titleBottom} > ${overlap.dockTop})`);
      await context.close();
    }
    console.log("record-audio-file: ok");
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
