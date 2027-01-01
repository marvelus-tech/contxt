#!/usr/bin/env node
/**
 * Copy account app for GitHub Pages (cntxt/app/).
 *
 * Usage:
 *   npm run publish:app
 *   PAGES_APP_DIR=/path/to/marvelus-tech.github.io/cntxt/app node scripts/publish-app-assets.mjs
 */
import { cp, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const staging = join(root, "export/app-pages");
const outDir = process.env.PAGES_APP_DIR ? resolve(process.env.PAGES_APP_DIR) : staging;

const fromApp = join(root, "web/app");
const fromSession = join(root, "web/session");
const fromLive = join(root, "web/live");
const fromWeb = join(root, "web");

const appFiles = [
  "index.html",
  "sessions.html",
  "session.html",
  "knowledge.html",
  "knowledge-base.html",
  "settings.html",
  "privacy.html",
  "terms.html",
  "sign-in.js",
  "sessions.js",
  "knowledge.js",
  "knowledge-base.js",
  "pdf-extract.js",
  "session-view.js",
  "share.html",
  "share-view.js",
  "present.html",
  "present-view.js",
  "snapshot-normalize.js",
  "api-client.js",
  "api-session.js",
  "api-config.json",
  "api-config.example.json",
  "app.css",
];

for (const dir of new Set([staging, outDir])) {
  await mkdir(dir, { recursive: true });
  for (const file of appFiles) {
    await cp(join(fromApp, file), join(dir, file));
  }
  await mkdir(join(dir, "vendor/pdfjs"), { recursive: true });
  await cp(join(fromApp, "vendor/pdfjs/pdf.min.mjs"), join(dir, "vendor/pdfjs/pdf.min.mjs"));
  await cp(join(fromApp, "vendor/pdfjs/pdf.worker.min.mjs"), join(dir, "vendor/pdfjs/pdf.worker.min.mjs"));
  await cp(join(fromSession, "session.css"), join(dir, "session.css"));
  await cp(join(root, "web/record/record.css"), join(dir, "record.css"));
  await cp(join(fromLive, "insight-workspace.js"), join(dir, "insight-workspace.js"));
  await cp(join(fromLive, "snippet-text.js"), join(dir, "snippet-text.js"));
  await cp(join(fromLive, "fact-repair.js"), join(dir, "fact-repair.js"));
  await cp(join(fromLive, "topic-presentation.js"), join(dir, "topic-presentation.js"));
  await cp(join(fromLive, "slide-layouts.js"), join(dir, "slide-layouts.js"));
  await cp(join(fromLive, "slide-layouts.css"), join(dir, "slide-layouts.css"));
  await cp(join(fromLive, "transcript-panel.js"), join(dir, "transcript-panel.js"));
  await cp(join(fromLive, "transcript-panel.css"), join(dir, "transcript-panel.css"));
  await cp(join(fromWeb, "api-friendly.js"), join(dirname(dir), "api-friendly.js"));
  await cp(join(fromWeb, "footer.js"), join(dirname(dir), "footer.js"));
  await cp(join(fromWeb, "shell.js"), join(dirname(dir), "shell.js"));
  await cp(join(fromWeb, "nav.js"), join(dirname(dir), "nav.js"));
  await cp(join(fromWeb, "shared.css"), join(dirname(dir), "shared.css"));
}

console.log(`publish-app-assets → ${outDir}`);
if (outDir === staging) {
  console.log("Set PAGES_APP_DIR to sync marvelus-tech.github.io/cntxt/app/");
  console.log("Set apiBaseUrl in cntxt/app/api-config.json after deploying contxt-api.");
}