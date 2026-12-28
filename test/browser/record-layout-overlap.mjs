#!/usr/bin/env node
/**
 * Record layout: dock never covers card or transcript content, and pause/stop stay reachable.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../..");
const API = "https://contxt-api.marvelus.workers.dev";

const VIEWPORTS = [
  { name: "narrow", width: 320, height: 700 },
  { name: "small", width: 360, height: 740 },
  { name: "mobile", width: 390, height: 844 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "laptop", width: 1280, height: 800 },
  { name: "desktop", width: 1440, height: 900 },
];

function rectsOverlap(a, b) {
  const gap = 1;
  return a.top < b.bottom - gap && a.bottom > b.top + gap && a.left < b.right && a.right > b.left;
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
  assert.ok(indexHtml.includes("record-transcript-panel"), `published index missing panel at ${indexPath}`);
  return {
    smokeRoot,
    url: "http://127.0.0.1:4173/cntxt/sessions/record/index.html",
  };
}

async function setPhase(page, phase) {
  await page.evaluate((next) => {
    const mapped = next === "empty" ? "idle" : next;
    window.dispatchEvent(new CustomEvent("cntxt-record-phase", { detail: mapped }));
    const actions = document.getElementById("session-actions");
    if (next === "empty") {
      document.getElementById("record-coach")?.removeAttribute("hidden");
      if (actions) actions.hidden = true;
      return;
    }
    document.getElementById("record-coach")?.setAttribute("hidden", "");
    if (next === "stopped") {
      if (actions) actions.hidden = false;
      return;
    }
    document.querySelector(".record-dock")?.classList.add("is-metering");
    if (actions) actions.hidden = true;
  }, phase);
}

async function injectLiveCards(page) {
  await page.evaluate(() => {
    const deck = document.getElementById("topic-detail");
    const nav = document.getElementById("deck-nav");
    if (nav) nav.hidden = false;
    const count = document.getElementById("carousel-count");
    if (count) count.textContent = "Insight 4 of 4";
    if (deck) {
      const slides = [1, 2, 3, 4]
        .map(
          (n) => `
        <article class="topic-slide${n === 4 ? " is-active" : ""}" data-page-id="demo-${n}">
          <div class="topic-slide__frame topic-slide__frame--present slide-layout slide-layout--image-split" data-layout="image-split">
            <div class="slide-layout__media">
              <figure class="slide-media is-portrait">
                <img class="topic-slide__img" alt="Portrait" width="320" height="400"
                  src="data:image/svg+xml,${encodeURIComponent(
                    `<svg xmlns='http://www.w3.org/2000/svg' width='320' height='400'><rect width='320' height='400' fill='#c5b8a5'/><circle cx='160' cy='130' r='70' fill='#8d6b4f'/><rect x='70' y='220' width='180' height='160' fill='#3d4a63'/></svg>`,
                  )}">
              </figure>
            </div>
            <div class="topic-slide__body slide-layout__body">
              <div class="topic-slide__heading">
                <p class="topic-slide__eyebrow">You · 0:27</p>
                <h3 class="topic-slide__title">George H. W. Bush vomiting incident</h3>
              </div>
              <p class="topic-slide__insight">While attending a banquet hosted by Prime Minister of Japan Kiichi Miyazawa on January 8, 1992, President of the United States George H. W. Bush fainted after vomiting onto Miyazawa's lap at around 20:20 JST. The visit was part of a twelve-day trade trip across Asia.</p>
              <a class="topic-slide__source source-chip" href="https://en.wikipedia.org/wiki/George_H._W._Bush_vomiting_incident">Wikipedia</a>
            </div>
          </div>
        </article>`,
        )
        .join("");
      deck.innerHTML = slides;
    }
    const ol = document.getElementById("transcript");
    if (ol) {
      ol.replaceChildren();
      for (let i = 1; i <= 8; i += 1) {
        const li = document.createElement("li");
        li.textContent = `Line ${i}: The federal budget deficit was over three hundred billion dollars, and the Senate discussed the full appropriations bill in detail.`;
        ol.appendChild(li);
      }
      document.getElementById("record-transcript-panel")?.classList.add("has-lines");
    }
  });
}

async function measure(page) {
  return page.evaluate(() => {
    const box = (el) => {
      if (!el) return null;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return null;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return null;
      return { top: r.top, left: r.left, bottom: r.bottom, right: r.right };
    };
    const dock = document.querySelector(".record-dock");
    const dockHidden = !dock || getComputedStyle(dock).display === "none";
    return {
      dockHidden,
      dock: dockHidden ? null : box(dock),
      pause: box(document.getElementById("btn-record-pause")),
      stop: box(document.getElementById("btn-record-stop")),
      record: box(document.getElementById("btn-mic")),
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  });
}

async function scrollClear(page, selector, label) {
  const result = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const scroller = document.querySelector(".record-body");
    const dock = document.querySelector(".record-dock");
    if (!el) return { missing: true };
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (scroller) {
      const er = el.getBoundingClientRect();
      const sr = scroller.getBoundingClientRect();
      const dockBox = dock && getComputedStyle(dock).display !== "none" ? dock.getBoundingClientRect() : null;
      const clearBottom = Math.min(sr.bottom, dockBox ? dockBox.top : sr.bottom);
      if (er.bottom > clearBottom) scroller.scrollTop += er.bottom - clearBottom + 8;
      if (er.top < sr.top) scroller.scrollTop -= sr.top - er.top + 8;
    }
    const rect = el.getBoundingClientRect();
    const dockRect =
      dock && getComputedStyle(dock).display !== "none" ? dock.getBoundingClientRect() : null;
    return {
      missing: false,
      rect: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right },
      dock: dockRect
        ? { top: dockRect.top, bottom: dockRect.bottom, left: dockRect.left, right: dockRect.right }
        : null,
    };
  }, selector);
  assert.ok(!result.missing, `${label}: missing ${selector}`);
  if (result.dock) {
    assert.ok(
      !rectsOverlap(result.rect, result.dock),
      `${label}: ${selector} still overlaps dock after scrolling clear (el.bottom=${result.rect.bottom}, dock.top=${result.dock.top})`,
    );
    assert.ok(
      result.rect.bottom <= result.dock.top + 1,
      `${label}: ${selector} is not fully above the dock`,
    );
  }
}

async function assertMeterClearOfTimer(page, label) {
  const result = await page.evaluate(() => {
    const timer = document.querySelector(".record-timer");
    const spectrum = document.querySelector(".record-spectrum");
    if (!timer || !spectrum) return { missing: true };
    const timerBox = timer.getBoundingClientRect();
    const spectrumBox = spectrum.getBoundingClientRect();
    const segs = [...document.querySelectorAll(".record-spectrum__seg")]
      .map((seg) => seg.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0);
    const painted = segs.reduce(
      (acc, box) => ({
        top: Math.min(acc.top, box.top),
        bottom: Math.max(acc.bottom, box.bottom),
        left: Math.min(acc.left, box.left),
        right: Math.max(acc.right, box.right),
      }),
      { top: Infinity, bottom: -Infinity, left: Infinity, right: -Infinity },
    );
    const hit = document.elementFromPoint(
      Math.round(timerBox.left + Math.min(24, timerBox.width / 2)),
      Math.round(timerBox.top + timerBox.height / 2),
    );
    return {
      missing: false,
      mobile: window.innerWidth <= 820,
      timerBottom: timerBox.bottom,
      spectrumTop: spectrumBox.top,
      spectrumWidth: spectrumBox.width,
      viewport: window.innerWidth,
      paintedTop: painted.top,
      paintedBottom: painted.bottom,
      paintedLeft: painted.left,
      timerRight: timerBox.right,
      hitTimer: Boolean(hit && (timer === hit || timer.contains(hit))),
      hitClass: hit?.className ?? "",
    };
  });
  assert.ok(!result.missing, `${label}: timer or meter missing`);
  assert.ok(result.hitTimer, `${label}: timer is covered by ${result.hitClass}`);
  if (result.mobile) {
    assert.ok(
      result.paintedTop >= result.timerBottom - 1,
      `${label}: meter segments paint over the timer (seg.top=${result.paintedTop}, timer.bottom=${result.timerBottom})`,
    );
    assert.ok(
      result.spectrumTop >= result.timerBottom - 1,
      `${label}: meter is not below the timer`,
    );
    assert.ok(
      result.spectrumWidth <= Math.min(180, result.viewport * 0.55),
      `${label}: meter is too wide (${result.spectrumWidth}px)`,
    );
  } else {
    assert.ok(
      result.paintedLeft >= result.timerRight - 1,
      `${label}: meter segments overlap the timer`,
    );
  }
}

async function assertHeaderState(page, phase, label) {
  const result = await page.evaluate(() => {
    const cta = document.querySelector(".cntxt-top__end [data-cntxt-record]");
    const chip = document.getElementById("live-chip");
    const title = document.getElementById("session-title")?.textContent?.trim() ?? "";
    const meta = document.getElementById("session-meta");
    const phaseText = document.getElementById("record-timer-phase");
    return {
      headerCta: Boolean(cta),
      liveChip: Boolean(chip && !chip.hidden && getComputedStyle(chip).display !== "none"),
      title,
      metaVisible: Boolean(meta && getComputedStyle(meta).display !== "none"),
      phaseText: phaseText && !phaseText.hidden ? phaseText.textContent?.trim() ?? "" : "",
    };
  });
  assert.equal(result.headerCta, false, `${label}: record page still shows a header recording control`);
  assert.equal(result.liveChip, false, `${label}: Live label is still visible`);
  assert.equal(result.title, "Session", `${label}: heading is ${result.title}`);
  assert.equal(result.metaVisible, false, `${label}: session status is still shown above the tray`);
  if (phase === "paused") assert.equal(result.phaseText, "Paused", `${label}: paused status`);
  if (phase === "reconnecting") assert.equal(result.phaseText, "Reconnecting…", `${label}: reconnecting status`);
}

async function assertControlReachable(page, selector, label) {
  const hit = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return { ok: false, reason: "missing" };
    const r = el.getBoundingClientRect();
    const inView = r.top >= 0 && r.bottom <= window.innerHeight + 1 && r.left >= 0 && r.right <= window.innerWidth + 1;
    const midX = r.left + r.width / 2;
    const midY = r.top + r.height / 2;
    const topEl = document.elementFromPoint(midX, midY);
    return {
      ok: inView && Boolean(topEl && (el === topEl || el.contains(topEl))),
      inView,
      reason: inView ? "covered" : "offscreen",
    };
  }, selector);
  assert.ok(hit.ok, `${label}: ${selector} is not reachable (${hit.reason})`);
}

async function assertScrollportSeparated(page, label) {
  const result = await page.evaluate(() => {
    const head = document.querySelector(".session-head");
    const body = document.querySelector(".record-body");
    const dock = document.querySelector(".record-dock");
    const headBox = head.getBoundingClientRect();
    const bodyBox = body.getBoundingClientRect();
    const dockBox = dock.getBoundingClientRect();
    body.scrollTop = Math.min(body.scrollHeight, 180);
    const headerHit = document.elementFromPoint(Math.round(headBox.left + 48), Math.round(headBox.bottom - 8));
    const dockHit = document.elementFromPoint(Math.round(dockBox.left + 48), Math.round(dockBox.top + 10));
    const headerText = headerHit?.closest?.(".record-body") ? headerHit.textContent?.trim().slice(0, 40) : "";
    const dockText = dockHit?.closest?.(".record-body") ? dockHit.textContent?.trim().slice(0, 40) : "";
    const meta = document.getElementById("session-meta");
    const metaBox = meta && !meta.hidden ? meta.getBoundingClientRect() : null;
    const dockPad = Number.parseFloat(getComputedStyle(dock).paddingBottom);
    return {
      headBottom: headBox.bottom,
      bodyTop: bodyBox.top,
      bodyBottom: bodyBox.bottom,
      dockTop: dockBox.top,
      headerText,
      dockText,
      headBg: getComputedStyle(head).backgroundColor,
      dockBg: getComputedStyle(dock).backgroundColor,
      metaBottom: metaBox ? metaBox.bottom : null,
      dockPad,
    };
  });
  assert.ok(result.bodyTop >= result.headBottom - 1, `${label}: scrollport overlaps the session header`);
  assert.ok(result.bodyBottom <= result.dockTop - 4, `${label}: scrollport sits flush against the recording bar`);
  assert.equal(result.headerText, "", `${label}: scrolled content is visible in the header (${result.headerText})`);
  assert.equal(result.dockText, "", `${label}: scrolled content is visible in the recording bar (${result.dockText})`);
  assert.notEqual(result.headBg, "rgba(0, 0, 0, 0)", `${label}: session header background is transparent`);
  assert.notEqual(result.dockBg, "rgba(0, 0, 0, 0)", `${label}: recording bar background is transparent`);
  if (result.metaBottom != null) {
    assert.ok(
      result.bodyTop - result.metaBottom >= 8,
      `${label}: session header copy sits too close to scrolled content (${result.bodyTop - result.metaBottom}px)`,
    );
  }
  assert.ok(result.dockPad >= 12, `${label}: recording bar bottom padding is ${result.dockPad}px`);
}

async function injectTallSlide(page) {
  await page.evaluate(() => {
    const deck = document.getElementById("topic-detail");
    if (!deck) return;
    deck.innerHTML = `
      <article class="topic-slide is-active" data-page-id="washu-tall">
        <div class="topic-slide__frame topic-slide__frame--present slide-layout slide-layout--image-split" data-layout="image-split">
          <div class="slide-layout__media">
            <div class="slide-gallery" data-gallery>
              <div class="slide-gallery__mosaic" data-count="1">
                <figure class="slide-media slide-media--hero">
                  <img class="topic-slide__img" alt="Campus" width="960" height="640"
                    src="data:image/svg+xml,${encodeURIComponent(
                      `<svg xmlns='http://www.w3.org/2000/svg' width='960' height='640'><rect width='960' height='640' fill='#8eb4d4'/><rect x='180' y='220' width='600' height='280' fill='#d9d3c7'/></svg>`,
                    )}">
                </figure>
              </div>
              <button type="button" class="slide-gallery__open">View 8 images</button>
            </div>
          </div>
          <div class="topic-slide__body slide-layout__body">
            <div class="topic-slide__heading">
              <p class="topic-slide__eyebrow">You · 0:35</p>
              <h3 class="topic-slide__title">Washington University in St. Louis</h3>
            </div>
            <p class="topic-slide__insight">Washington University in St. Louis is a private research university in the St. Louis metropolitan area, Missouri, United States.</p>
            <ul class="topic-slide__support" aria-label="Supporting context">
              <li>The university publishes campus visit information for guests and lists upcoming events on its website.</li>
              <li>Its Danforth Campus sits beside Forest Park in St. Louis.</li>
            </ul>
            <p class="spoken-hook">"The debate is taking place before an audience in the athletic complex."</p>
            <p class="slide-sources" aria-label="Sources"><span class="slide-sources__label">Sources:</span> <a class="topic-slide__source source-chip" href="https://en.wikipedia.org/wiki/Washington_University_in_St._Louis">Wikipedia</a>, <a class="topic-slide__source source-chip" href="https://wustl.edu/visit">Company website</a></p>
          </div>
        </div>
      </article>`;
  });
}

async function assertTallSlideClearsDock(page, label) {
  await injectTallSlide(page);
  await page.evaluate(() => {
    const body = document.querySelector(".record-body");
    if (body) body.scrollTop = 0;
  });
  for (const sel of [".spoken-hook", ".slide-sources", ".slide-gallery__open", ".topic-slide__title"]) {
    await scrollClear(page, sel, `${label} tall`);
  }
  await page.evaluate(() => {
    const body = document.querySelector(".record-body");
    if (body) body.scrollTop = body.scrollHeight;
  });
  const end = await page.evaluate(() => {
    const dock = document.querySelector(".record-dock").getBoundingClientRect();
    const sources = document.querySelector(".slide-sources").getBoundingClientRect();
    const quote = document.querySelector(".spoken-hook").getBoundingClientRect();
    return {
      quoteBottom: quote.bottom,
      sourcesBottom: sources.bottom,
      dockTop: dock.top,
    };
  });
  assert.ok(
    end.sourcesBottom <= end.dockTop - 4,
    `${label}: tall slide Sources stay under the recording bar after scrolling (sources.bottom=${end.sourcesBottom}, dock.top=${end.dockTop})`,
  );
  assert.ok(
    end.quoteBottom <= end.dockTop - 4,
    `${label}: tall slide quote stays under the recording bar after scrolling (quote.bottom=${end.quoteBottom}, dock.top=${end.dockTop})`,
  );
}

async function checkState(page, viewport, phase) {
  const label = `${viewport}-${phase}`;
  await setPhase(page, phase);
  if (phase !== "empty") await injectLiveCards(page);

  const snap = await measure(page);
  await assertHeaderState(page, phase, label);
  await assertScrollportSeparated(page, label);
  if (phase === "stopped") {
    assert.ok(snap.dock, `${label}: save bar missing after stop`);
    assert.ok(snap.dock.bottom <= snap.viewport.height + 1, `${label}: save bar extends below the viewport`);
  } else {
    assert.ok(snap.dock, `${label}: dock missing`);
    assert.ok(snap.dock.bottom <= snap.viewport.height + 1, `${label}: dock extends below the viewport`);
  }

  if (phase === "empty") {
    await scrollClear(page, "#record-coach", label);
    await scrollClear(page, ".insight-deck__empty", label);
    await assertControlReachable(page, "#btn-mic", label);
    await page.locator("#btn-transcript").scrollIntoViewIfNeeded();
    await assertControlReachable(page, "#btn-transcript", label);
    return;
  }

  const cardBits = [
    ".topic-slide.is-active .topic-slide__title",
    ".topic-slide.is-active .topic-slide__insight",
    ".topic-slide.is-active .topic-slide__source",
    ".topic-slide.is-active .topic-slide__img",
  ];
  for (const sel of cardBits) await scrollClear(page, sel, label);
  await assertTallSlideClearsDock(page, label);
  await page.locator("#btn-transcript").scrollIntoViewIfNeeded();
  await assertControlReachable(page, "#btn-transcript", label);

  if (phase === "live" || phase === "paused" || phase === "reconnecting") {
    await assertMeterClearOfTimer(page, label);
    await assertControlReachable(page, "#btn-record-pause", label);
    await assertControlReachable(page, "#btn-record-stop", label);
    if (page.viewportSize().width < 860) {
      await assertControlReachable(page, "#nav-toggle", label);
    }
    await assertControlReachable(page, "#btn-transcript", label);
  }
  if (phase === "stopped") {
    await scrollClear(page, "#session-actions", label);
    await scrollClear(page, ".session-outcome__title", label);
    await assertControlReachable(page, "#btn-save-account", label);
  }
}

async function main() {
  const { smokeRoot, url } = await prepPublishedTree();
  const server = spawn("python3", ["-m", "http.server", "4173", "--bind", "127.0.0.1"], {
    cwd: smokeRoot,
    detached: true,
    stdio: "ignore",
  });
  server.unref();
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch();
  try {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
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
      for (const phase of ["empty", "live", "paused", "reconnecting", "stopped"]) {
        await checkState(page, viewport.name, phase);
      }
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
