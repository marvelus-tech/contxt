#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { renderSlideFrameHtml } from "../../web/live/slide-layouts.js";

const root = resolve(import.meta.dirname, "../..");
const outDir = "/opt/cursor/artifacts";
const API = "https://contxt-api.marvelus.workers.dev";

const WIKI_IMAGES = {
  bush: "https://thumb.wikimedia.org/wikipedia/commons/thumb/2/2d/George_H._W._Bush_presidential_portrait_%28cropped_5%29.jpg/960px-George_H._W._Bush_presidential_portrait_%28cropped_5%29.jpg",
  whiteHouse: "https://upload.wikimedia.org/wikipedia/commons/thumb/1/1d/White_House_north_and_south_sides.jpg/1280px-White_House_north_and_south_sides.jpg",
  capitol: "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/9f/US_Capitol_east_side.JPG/960px-US_Capitol_east_side.JPG",
  lincoln: "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/62/Lincoln_Memorial_east_side.JPG/960px-Lincoln_Memorial_east_side.JPG",
  oval: "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/ec/View_of_Oval_Office_in_2017.jpg/960px-View_of_Oval_Office_in_2017.jpg",
  budget: "https://upload.wikimedia.org/wikipedia/commons/4/49/Fy2024_federal_budget.png",
};

async function prep() {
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
  const micPath = join(recordDir, "mic-config.json");
  const mic = JSON.parse(await readFile(micPath, "utf8"));
  mic.tokenUrl = "https://example.test/token";
  await writeFile(micPath, `${JSON.stringify(mic, null, 2)}\n`);
  return { smokeRoot, url: "http://127.0.0.1:4191/cntxt/sessions/record/index.html" };
}

async function openPage(browser, url, viewport) {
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
  await page.waitForSelector("#btn-transcript", { timeout: 10_000 });
  return { context, page };
}

async function setLive(page) {
  await page.evaluate(() => {
    document.getElementById("record-coach")?.setAttribute("hidden", "");
    const dock = document.querySelector(".record-dock");
    const layout = document.querySelector(".record-layout");
    dock?.classList.add("is-capturing", "is-live", "is-metering");
    layout?.classList.add("is-capturing");
    document.getElementById("live-chip")?.removeAttribute("hidden");
    const lines = [
      "The federal budget deficit was over three hundred billion dollars.",
      "George Bush was the president of the United States in 1992.",
      "Ross Perot talked about the deficit and the national debt.",
    ];
    const ol = document.getElementById("transcript");
    if (ol) {
      ol.replaceChildren();
      for (const text of lines) {
        const li = document.createElement("li");
        li.textContent = text;
        ol.appendChild(li);
      }
    }
  });
}

function layoutPage(kind) {
  const facts = [
    {
      text: "George H. W. Bush was the 41st president of the United States, serving from 1989 to 1993.",
      sourceUrl: "https://en.wikipedia.org/wiki/George_H._W._Bush",
      sourceTitle: "George H. W. Bush",
    },
    {
      text: "The 1992 United States federal budget deficit was over $290 billion.",
      sourceUrl: "https://en.wikipedia.org/wiki/1992_United_States_federal_budget",
      sourceTitle: "1992 United States federal budget",
    },
  ];
  const images = {
    text: [],
    data: [],
    "image-split": [{ url: WIKI_IMAGES.bush, alt: "George H. W. Bush", width: 800, height: 1094, credit: "Wikipedia: George H. W. Bush" }],
    "image-wide": [{ url: WIKI_IMAGES.lincoln, alt: "Lincoln Memorial", width: 960, height: 415, credit: "Wikipedia: Lincoln Memorial" }],
    "image-pair": [
      { url: WIKI_IMAGES.bush, alt: "George H. W. Bush", width: 800, height: 1094, credit: "Wikipedia: George H. W. Bush" },
      { url: WIKI_IMAGES.capitol, alt: "United States Capitol", width: 800, height: 425, credit: "Wikipedia: United States Capitol" },
    ],
    mosaic: [
      { url: WIKI_IMAGES.bush, alt: "George H. W. Bush", width: 800, height: 1094, credit: "Wikipedia: George H. W. Bush" },
      { url: WIKI_IMAGES.capitol, alt: "United States Capitol", width: 800, height: 425, credit: "Wikipedia: United States Capitol" },
      { url: WIKI_IMAGES.whiteHouse, alt: "White House", width: 1280, height: 1465, credit: "Wikipedia: White House" },
      { url: WIKI_IMAGES.budget, alt: "Federal budget chart", width: 910, height: 890, credit: "Wikipedia: United States federal budget" },
    ],
    gallery: [
      { url: WIKI_IMAGES.bush, alt: "George H. W. Bush", width: 800, height: 1094, credit: "Wikipedia: George H. W. Bush" },
      { url: WIKI_IMAGES.capitol, alt: "United States Capitol", width: 800, height: 425, credit: "Wikipedia: United States Capitol" },
      { url: WIKI_IMAGES.whiteHouse, alt: "White House", width: 1280, height: 1465, credit: "Wikipedia: White House" },
      { url: WIKI_IMAGES.lincoln, alt: "Lincoln Memorial", width: 960, height: 415, credit: "Wikipedia: Lincoln Memorial" },
      { url: WIKI_IMAGES.oval, alt: "Oval Office", width: 960, height: 640, credit: "Wikipedia: Oval Office" },
    ],
  };
  return {
    id: `layout-${kind}`,
    title: "George H. W. Bush",
    currentSpeaker: "You",
    createdAtMs: 27000,
    currentClaim: "George Bush was the president of the United States in 1992.",
    facts,
    presentation: {
      images: images[kind] ?? [],
      datapoints:
        kind === "data"
          ? [
              { value: "$290", unit: "billion", label: "1992 federal budget deficit" },
              { value: "41", unit: "", label: "president of the United States" },
            ]
          : [],
      imageStatus: images[kind]?.length ? "ready" : "miss",
    },
  };
}

async function showLayout(page, kind) {
  const html = renderSlideFrameHtml(layoutPage(kind), {
    title: "George H. W. Bush",
    eyebrow: "You · 0:27",
    hook: "George Bush was the president of the United States in 1992.",
    keyFact: "George H. W. Bush was the 41st president of the United States, serving from 1989 to 1993.",
  });
  await page.evaluate((frame) => {
    const deck = document.getElementById("topic-detail");
    const nav = document.getElementById("deck-nav");
    if (nav) nav.hidden = false;
    const count = document.getElementById("carousel-count");
    if (count) count.textContent = "Insight 1 of 1";
    if (deck) {
      deck.innerHTML = `<article class="topic-slide is-active" data-page-id="layout">${frame}</article>`;
    }
  }, html);
  await page.waitForFunction(
    () => [...document.querySelectorAll(".slide-layout img")].every((img) => img.complete),
    { timeout: 12_000 },
  ).catch(() => {});
  await page.evaluate(() => {
    document.querySelector(".record-body")?.scrollTo(0, 0);
  });
  await page.waitForTimeout(250);
}

async function shot(page, name) {
  await page.screenshot({ path: join(outDir, name), fullPage: false });
}

async function main() {
  await mkdir(outDir, { recursive: true });
  const { smokeRoot, url } = await prep();
  const server = spawn("python3", ["-m", "http.server", "4191", "--bind", "127.0.0.1"], {
    cwd: smokeRoot,
    detached: true,
    stdio: "ignore",
  });
  server.unref();
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch();
  try {
    const viewports = [
      { name: "1440", width: 1440, height: 900 },
      { name: "390", width: 390, height: 844 },
      { name: "360", width: 360, height: 740 },
    ];
    const layouts = ["text", "image-split", "image-wide", "image-pair", "mosaic", "gallery", "data"];
    for (const viewport of viewports) {
      const { context, page } = await openPage(browser, url, viewport);
      await setLive(page);
      await showLayout(page, "image-split");
      await shot(page, `record-transcript-closed-${viewport.name}.png`);
      await page.click("#btn-transcript");
      await page.waitForTimeout(200);
      await shot(page, `record-transcript-open-${viewport.name}.png`);
      await page.keyboard.press("Escape");
      for (const kind of layouts) {
        await showLayout(page, kind);
        await shot(page, `slide-${kind}-${viewport.name}.png`);
      }
      await context.close();
    }
    console.log("screenshots written to", outDir);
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

await main();
