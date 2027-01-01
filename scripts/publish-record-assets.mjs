#!/usr/bin/env node
/**
 * Copy record page + mic bundles for GitHub Pages.
 *
 * Usage:
 *   npm run build && node scripts/publish-record-assets.mjs
 *   PAGES_RECORD_DIR=/path/to/marvelus-tech.github.io/cntxt/sessions/record node scripts/publish-record-assets.mjs
 */
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { syncPublishedAuthModules } from "./lib/auth-module-publish.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const staging = join(root, "export/record-pages");
const outDir = process.env.PAGES_RECORD_DIR ? resolve(process.env.PAGES_RECORD_DIR) : staging;

const fromPlay = join(root, "web/play");
const fromRecord = join(root, "web/record");
const fromApp = join(root, "web/app");
const fromSession = join(root, "web/session");
const fromLive = join(root, "web/live");
const fromHelp = join(root, "web/help");
const helpPages = ["saving-sessions.html", "live-research.html", "faq.html"];
const fromFaq = join(root, "web/faq");

const micAssets = ["mic-engine.js", "mic-worklet.js", "mic.js", "file-audio.js"];
const recordAssets = [
  "index.html",
  "record.js",
  "record.css",
  "record-save.js",
  "api-client.js",
  "api-session.js",
  "api-config.json",
  "api-config.example.json",
  "mic-config.json",
  "mic-config.example.json",
];
const fromWeb = join(root, "web");
const sharedAssets = [
  { src: join(fromSession, "session.css"), dest: "session.css" },
  { src: join(fromLive, "insight-workspace.js"), dest: "insight-workspace.js" },
  { src: join(fromLive, "snippet-text.js"), dest: "snippet-text.js" },
  { src: join(fromLive, "topic-presentation.js"), dest: "topic-presentation.js" },
  { src: join(fromLive, "fact-repair.js"), dest: "fact-repair.js" },
  { src: join(fromLive, "slide-layouts.js"), dest: "slide-layouts.js" },
  { src: join(fromLive, "slide-layouts.css"), dest: "slide-layouts.css" },
  { src: join(fromLive, "transcript-panel.js"), dest: "transcript-panel.js" },
  { src: join(fromLive, "transcript-panel.css"), dest: "transcript-panel.css" },
];
const fontAssets = [
  "inter-latin-wght-normal.woff2",
  "newsreader-latin-wght-normal.woff2",
  "ibm-plex-mono-latin-400-normal.woff2",
  "ibm-plex-mono-latin-500-normal.woff2",
];
const sharedCssSrc = join(fromWeb, "shared.css");

const playStubPages = ["index.html", "deck.html"];

/** Record HTML links ../../shared.css (cntxt root), not sessions/. */
async function syncCntxtTokens(cntxtRoot, sessionsDir) {
  await mkdir(join(cntxtRoot, "fonts"), { recursive: true });
  await cp(sharedCssSrc, join(cntxtRoot, "shared.css"));
  for (const file of ["favicon.svg", "favicon.ico"]) {
    await cp(join(fromWeb, file), join(cntxtRoot, file));
  }
  for (const file of fontAssets) {
    await cp(join(fromWeb, "fonts", file), join(cntxtRoot, "fonts", file));
  }
  await cp(fromFaq, join(cntxtRoot, "faq"), { recursive: true });
  await cp(join(fromWeb, "footer.js"), join(cntxtRoot, "footer.js"));
  await cp(join(fromWeb, "shell.js"), join(cntxtRoot, "shell.js"));
  await cp(join(fromWeb, "nav.js"), join(cntxtRoot, "nav.js"));
  await mkdir(join(cntxtRoot, "agent"), { recursive: true });
  await cp(join(fromWeb, "agent/cntxt-agent.js"), join(cntxtRoot, "agent/cntxt-agent.js"));
  await cp(join(root, "web/site/llms.txt"), join(cntxtRoot, "llms.txt"));
  await syncPublishedAuthModules({
    webRoot: fromWeb,
    cntxtRoot,
    sessionsDir: sessionsDir ?? undefined,
  });
  const playDir = join(cntxtRoot, "play");
  await mkdir(playDir, { recursive: true });
  for (const page of playStubPages) {
    await cp(join(fromPlay, page), join(playDir, page));
  }
  console.log(`cntxt tokens → ${cntxtRoot}`);
  if (sessionsDir) {
    console.log(`auth modules → ${sessionsDir} (../app/api-client.js imports)`);
  }
  for (const page of playStubPages) {
    console.log(`play stub → ${join(playDir, page)}`);
  }
}

/** Keep Pages mic token when repo ships an empty dev placeholder. */
async function copyRecordAsset(dir, file) {
  const dest = join(dir, file);
  const src =
    file === "api-session.js" ? join(fromApp, file) : join(fromRecord, file);
  if (file === "mic-config.json" && dir !== staging) {
    let previousToken = "";
    try {
      const prev = JSON.parse(await readFile(dest, "utf8"));
      previousToken = prev.tokenUrl?.trim() ?? "";
    } catch {
      /* no existing Pages config */
    }
    await cp(src, dest);
    if (previousToken) {
      const next = JSON.parse(await readFile(dest, "utf8"));
      if (!next.tokenUrl?.trim()) {
        next.tokenUrl = previousToken;
        await writeFile(dest, `${JSON.stringify(next, null, 2)}\n`);
      }
    }
    return;
  }
  await cp(src, dest);
}

for (const dir of new Set([staging, outDir])) {
  await mkdir(dir, { recursive: true });
  for (const file of micAssets) {
    await cp(join(fromPlay, file), join(dir, file));
  }
  for (const file of recordAssets) {
    await copyRecordAsset(dir, file);
  }
  for (const { src, dest } of sharedAssets) {
    const destPath = join(dir, dest);
    await mkdir(dirname(destPath), { recursive: true });
    await cp(src, destPath);
  }
  await cp(join(fromWeb, "api-friendly.js"), join(dirname(dir), "api-friendly.js"));
}

if (outDir !== staging) {
  const cntxtRoot = resolve(outDir, "../..");
  const sessionsDir = dirname(outDir);
  await syncCntxtTokens(cntxtRoot, sessionsDir);
}

const helpTargets = new Set([
  join(root, "export/help"),
  join(dirname(outDir), "help"),
]);
for (const helpDir of helpTargets) {
  await mkdir(helpDir, { recursive: true });
  for (const page of helpPages) {
    await cp(join(fromHelp, page), join(helpDir, page));
  }
}

console.log(`publish-record-assets → ${outDir}`);
for (const helpDir of helpTargets) {
  for (const page of helpPages) {
    console.log(`help page → ${join(helpDir, page)}`);
  }
}
if (outDir === staging) {
  console.log("Set PAGES_RECORD_DIR to sync marvelus-tech.github.io/cntxt/sessions/record/");
  console.log("Help lands at cntxt/sessions/help/saving-sessions.html (sibling of record/).");
}