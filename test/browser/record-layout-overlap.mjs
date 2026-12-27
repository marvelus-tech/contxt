#!/usr/bin/env node
/**
 * Regression: record dock, insight cards, transcript, and summary must not overlap.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, devices } from "playwright";

const root = resolve(import.meta.dirname, "../..");

function rectsOverlap(a, b) {
  return a.top < b.bottom && a.bottom > b.top && a.left < b.right && a.right > b.left;
}

function assertNoOverlap(name, a, b, aRect, bRect) {
  assert.ok(!rectsOverlap(aRect, bRect), `${name}: ${a} overlaps ${b}`);
}

async function prepPublishedTree() {
  const smokeRoot = await mkdtemp(join(tmpdir(), "cntxt-overlap-"));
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
  const indexPath = join(cntxtRoot, "sessions/record/index.html");
  const indexHtml = await readFile(indexPath, "utf8");
  assert.ok(
    indexHtml.includes("record-transcript-panel"),
    `published index missing panel at ${indexPath}`,
  );
  return {
    smokeRoot,
    recordIndexPath: indexPath,
    port: 4173,
    url: "http://127.0.0.1:4173/cntxt/sessions/record/index.html",
  };
}

async function injectPopulatedState(page) {
  await page.evaluate(() => {
    const deck = document.getElementById("topic-detail");
    if (deck) {
      deck.innerHTML = `
        <article class="topic-slide is-active" data-page-id="demo-1">
          <div class="topic-slide__frame topic-slide__frame--present">
            <div class="topic-slide__body">
              <h3 class="topic-slide__title">United States federal budget</h3>
              <p class="topic-slide__insight">In fiscal year 1992 the U.S. federal budget deficit was about $290 billion.</p>
            </div>
          </div>
        </article>`;
    }
    const ol = document.getElementById("transcript");
    if (ol) {
      ol.replaceChildren();
      for (let i = 1; i <= 4; i += 1) {
        const li = document.createElement("li");
        li.textContent = `Line ${i}: full sentence with enough words to wrap on mobile without ellipsis truncation.`;
        ol.appendChild(li);
      }
      document.getElementById("record-transcript-panel")?.classList.add("has-lines");
    }
    document.querySelector(".record-layout")?.classList.add("is-post-session");
    document.querySelector(".record-dock")?.classList.add("is-post-session");
    const actions = document.getElementById("session-actions");
    if (actions) actions.hidden = false;
  });
}

async function checkLayout(page, label) {
  const recording = label.includes("recording");
  const names = recording
    ? ["card", "transcript"]
    : ["card", "transcript", "summary", "saveButton"];
  await page.evaluate(() => {
    const body = document.querySelector(".record-body");
    if (body) body.scrollTop = body.scrollHeight;
    document.querySelector(".record-layout")?.scrollTo(0, 1_000_000);
    window.scrollTo(0, document.body.scrollHeight);
  });

  const rects = await page.evaluate(() => {
    const pick = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return null;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return null;
      return { top: r.top, left: r.left, bottom: r.bottom, right: r.right, height: r.height };
    };
    const dockEl = document.querySelector(".record-dock");
    const dockHidden = dockEl?.classList.contains("is-post-session") || dockEl?.offsetParent === null;
    return {
      dockHidden,
      dock: dockHidden ? null : pick(".record-dock"),
      card: pick(".topic-slide.is-active .topic-slide__frame") ?? pick(".topic-slide__frame"),
      transcript: pick(".record-transcript-panel"),
      summary: pick(".session-outcome"),
      saveButton: pick("#btn-save-account"),
    };
  });

  for (const key of names) {
    assert.ok(rects[key], `${label}: missing ${key}`);
  }

  if (!rects.dockHidden && rects.dock) {
    assertNoOverlap(label, "dock", "card", rects.dock, rects.card);
    const slack = label.startsWith("desktop") ? 36 : 2;
    assert.ok(
      rects.dock.top >= rects.transcript.bottom - slack,
      `${label}: recording dock should sit below transcript (dock.top=${rects.dock.top}, transcript.bottom=${rects.transcript.bottom})`,
    );
    if (rects.summary) {
      assert.ok(
        rects.dock.top >= rects.summary.bottom - 2,
        `${label}: recording dock should sit below summary`,
      );
    }
  }
  if (!recording) {
    assertNoOverlap(label, "summary", "saveButton", rects.summary, rects.saveButton);
    assertNoOverlap(label, "summary", "transcript", rects.summary, rects.transcript);
  }
  assertNoOverlap(label, "card", "transcript", rects.card, rects.transcript);
  if (label.startsWith("mobile") && !recording) {
    assert.ok(
      rects.summary.bottom <= rects.transcript.top + 4,
      `${label}: summary should appear above transcript in the scroll column`,
    );
  }
}

async function main() {
  const { smokeRoot, url } = await prepPublishedTree();
  const server = spawn(
    "python3",
    ["-m", "http.server", "4173", "--bind", "127.0.0.1"],
    { cwd: smokeRoot, detached: true, stdio: "ignore" },
  );
  server.unref();
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch();
  try {
    for (const { name, width, height, device } of [
      { name: "desktop", width: 1280, height: 800 },
      { name: "mobile", width: 390, height: 844, device: "iPhone 13" },
    ]) {
      const context = device
        ? await browser.newContext({ ...devices[device], viewport: { width, height } })
        : await browser.newContext({ viewport: { width, height } });
      const page = await context.newPage();
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
      const html = await page.content();
      assert.ok(
        html.includes("record-transcript-panel"),
        `${name}: page.content missing panel (len=${html.length})`,
      );
      await page.evaluate(() => {
        document.querySelector(".record-dock")?.classList.add("is-capturing", "is-live");
        document.querySelector(".record-layout")?.classList.add("is-capturing");
      });
      await injectPopulatedState(page);
      await checkLayout(page, `${name}-stopped`);
      await page.evaluate(() => {
        document.querySelector(".record-dock")?.classList.remove("is-post-session");
        document.querySelector(".record-layout")?.classList.remove("is-post-session");
        const actions = document.getElementById("session-actions");
        if (actions) actions.hidden = true;
      });
      await checkLayout(page, `${name}-recording`);
      await context.close();
    }
    console.log("record-layout-overlap: ok");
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