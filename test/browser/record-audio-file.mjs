#!/usr/bin/env node
/**
 * Record page offers audio-file playback on desktop and mobile, the tray
 * does not cover the active slide title, and Stop resets after a file session.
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

function wavBytes(seconds = 8, sampleRate = 16000) {
  const samples = seconds * sampleRate;
  const dataSize = samples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples; i += 1) {
    buffer.writeInt16LE(Math.round(Math.sin(i / 18) * 1200), 44 + i * 2);
  }
  return buffer;
}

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
  const wavPath = join(smokeRoot, "tone.wav");
  const shortWavPath = join(smokeRoot, "short.wav");
  await writeFile(wavPath, wavBytes(8));
  await writeFile(shortWavPath, wavBytes(1));
  return { smokeRoot, wavPath, shortWavPath, url: "http://127.0.0.1:4175/cntxt/sessions/record/index.html" };
}

async function stopState(page) {
  return page.evaluate(() => {
    const button = document.getElementById("btn-record-stop");
    const label = button?.querySelector(".record-transport-btn__text")?.textContent?.trim() ?? "";
    return { disabled: Boolean(button?.disabled), label };
  });
}

async function waitForRecordReady(page) {
  await page.waitForFunction(() => typeof window.__cntxtStartFileSession === "function", null, { timeout: 15000 });
}

async function startFileSession(page, wavPath, viewportName) {
  await waitForRecordReady(page);
  await page.locator("#audio-file").setInputFiles(wavPath);
  await page.waitForFunction(
    () => document.getElementById("mic-status")?.textContent === "Playing the audio file.",
    null,
    { timeout: 15000 },
  );
  await page.waitForSelector("#btn-record-stop", { state: "visible", timeout: 5000 });
  const live = await stopState(page);
  assert.equal(live.disabled, false, `${viewportName}: Stop should be enabled while the file plays`);
  assert.equal(live.label, "Stop", `${viewportName}: Stop label while the file plays`);
}

async function stopFileSession(page, viewportName, when) {
  await page.locator("#btn-record-stop").click();
  await page.waitForFunction(
    () => {
      const button = document.getElementById("btn-record-stop");
      const label = button?.querySelector(".record-transport-btn__text")?.textContent?.trim() ?? "";
      return button && button.disabled === false && label === "Stop";
    },
    null,
    { timeout: 10000 },
  );
  const stopped = await stopState(page);
  assert.equal(stopped.disabled, false, `${viewportName}: Stop stayed disabled after ${when}`);
  assert.equal(stopped.label, "Stop", `${viewportName}: Stop stayed labeled Stopping after ${when}`);
}

async function main() {
  const { smokeRoot, wavPath, shortWavPath, url } = await prep();
  const server = spawn("python3", ["-m", "http.server", "4175", "--bind", "127.0.0.1"], {
    cwd: smokeRoot,
    detached: true,
    stdio: "ignore",
  });
  server.unref();
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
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
          body: JSON.stringify({ authenticated: true, user: { id: "u1", email: "demo@example.com" }, knowledgeBases: [], facts: [] }),
        }),
      );
      await page.route("https://example.com/api/mic/token", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ access_token: "test-mic-token" }),
        }),
      );
      await page.routeWebSocket(/api\.deepgram\.com/, () => {});
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await waitForRecordReady(page);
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

      const dockChrome = await page.evaluate(() => {
        const dock = document.querySelector(".record-dock");
        if (!dock) return null;
        const style = getComputedStyle(dock);
        return { borderTop: style.borderTopWidth, shadow: style.boxShadow };
      });
      assert.ok(dockChrome, `${viewport.name}: record dock missing`);
      assert.notEqual(dockChrome.borderTop, "0px", `${viewport.name}: tray lost its top border`);
      assert.notEqual(dockChrome.shadow, "none", `${viewport.name}: tray lost its shadow`);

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

      await page.reload({ waitUntil: "domcontentloaded" });
      await waitForRecordReady(page);
      await startFileSession(page, wavPath, viewport.name);
      await stopFileSession(page, viewport.name, "stopping mid-file");
      await startFileSession(page, wavPath, `${viewport.name} second session`);
      await stopFileSession(page, viewport.name, "stopping the second session");
      await waitForRecordReady(page);
      await page.locator("#audio-file").setInputFiles(shortWavPath);
      await page.waitForFunction(
        () => document.getElementById("mic-status")?.textContent === "Playing the audio file.",
        null,
        { timeout: 15000 },
      );
      await page.waitForFunction(
        () => {
          const button = document.getElementById("btn-record-stop");
          const label = button?.querySelector(".record-transport-btn__text")?.textContent?.trim() ?? "";
          const status = document.getElementById("mic-status")?.textContent ?? "";
          return status !== "Playing the audio file." && button && button.disabled === false && label === "Stop";
        },
        null,
        { timeout: 10000 },
      );
      const ended = await stopState(page);
      assert.equal(ended.disabled, false, `${viewport.name}: Stop stayed disabled after the file ended`);
      assert.equal(ended.label, "Stop", `${viewport.name}: Stop stayed labeled Stopping after the file ended`);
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
