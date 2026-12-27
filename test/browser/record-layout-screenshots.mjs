#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, devices } from "playwright";

const root = resolve(import.meta.dirname, "../..");
const outDir = "/opt/cursor/artifacts";

async function prepPublishedTree() {
  const smokeRoot = await mkdtemp(join(tmpdir(), "cntxt-shots-"));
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
    if (run.status !== 0) throw new Error(run.stderr || run.stdout);
  }
  return { smokeRoot, url: "http://127.0.0.1:4188/cntxt/sessions/record/index.html" };
}

async function injectPopulatedState(page) {
  await page.evaluate(() => {
    const deck = document.getElementById("topic-detail");
    if (deck) {
      deck.innerHTML = `
        <article class="topic-slide is-active" data-page-id="demo-1">
          <div class="topic-slide__frame topic-slide__frame--present">
            <div class="topic-slide__body">
              <h3 class="topic-slide__title">Presidency of George H. W. Bush</h3>
              <p class="topic-slide__insight">George H. W. Bush was president of the United States in 1992.</p>
              <p class="topic-slide__source"><a href="https://en.wikipedia.org/wiki/Presidency_of_George_H._W._Bush">Wikipedia</a></p>
            </div>
          </div>
        </article>`;
    }
    const ol = document.getElementById("transcript");
    if (ol) {
      ol.replaceChildren();
      const lines = [
        "The federal budget deficit was over 300 billion dollars in fiscal nineteen ninety two.",
        "The Soviet Union dissolved in December nineteen ninety one.",
        "Ross Perot ran an independent campaign in the nineteen ninety two presidential election.",
        "George Bush was the president of the United States in nineteen ninety two.",
      ];
      for (const text of lines) {
        const li = document.createElement("li");
        li.textContent = text;
        ol.appendChild(li);
      }
      document.getElementById("record-transcript-panel")?.classList.add("has-lines");
    }
    const stats = document.getElementById("session-outcome-stats");
    if (stats) {
      stats.innerHTML = `
        <div><dt>Finished sentences</dt><dd class="session-outcome__value">4</dd></div>
        <div><dt>Cited facts</dt><dd class="session-outcome__value">4</dd></div>`;
    }
    document.querySelector(".record-layout")?.classList.add("is-post-session");
    document.querySelector(".record-dock")?.classList.add("is-post-session");
    document.getElementById("session-actions").hidden = false;
    const meta = document.getElementById("session-meta");
    if (meta) meta.textContent = "Session complete · save your insights or record again";
  });
}

await mkdir(outDir, { recursive: true });
const { smokeRoot, url } = await prepPublishedTree();
spawnSync("python3", ["-m", "http.server", "4188", "--bind", "127.0.0.1"], {
  cwd: smokeRoot,
  detached: true,
  stdio: "ignore",
});
await new Promise((r) => setTimeout(r, 600));

const browser = await chromium.launch();
try {
  for (const { name, width, height, device } of [
    { name: "desktop-stopped", width: 1280, height: 800 },
    { name: "mobile-stopped", width: 390, height: 844, device: "iPhone 13" },
    { name: "desktop-recording", width: 1280, height: 800 },
    { name: "mobile-recording", width: 390, height: 844, device: "iPhone 13" },
  ]) {
    const context = device
      ? await browser.newContext({ ...devices[device], viewport: { width, height } })
      : await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
    const recording = name.includes("recording");
    if (recording) {
      await page.evaluate(() => {
        document.querySelector(".record-dock")?.classList.add("is-capturing", "is-live");
        document.querySelector(".record-layout")?.classList.add("is-capturing");
      });
    }
    await injectPopulatedState(page);
    if (recording) {
      await page.evaluate(() => {
        document.querySelector(".record-dock")?.classList.remove("is-post-session");
        document.querySelector(".record-layout")?.classList.remove("is-post-session");
        document.getElementById("session-actions").hidden = true;
        const meta = document.getElementById("session-meta");
        if (meta) meta.textContent = "Recording · speak checkable claims";
      });
    }
    await page.waitForTimeout(200);
    await page.screenshot({
      path: join(outDir, `record-layout-${name}.png`),
      fullPage: false,
    });
    await context.close();
  }
  console.log("screenshots →", outDir);
} finally {
  await browser.close();
  await rm(smokeRoot, { recursive: true, force: true });
}