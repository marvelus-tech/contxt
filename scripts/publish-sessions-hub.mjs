#!/usr/bin/env node
/**
 * Copy sessions hub index to GitHub Pages.
 *
 * Usage:
 *   npm run publish:sessions-hub
 *   PAGES_SESSIONS_DIR=/path/to/marvelus-tech.github.io/cntxt/sessions node scripts/publish-sessions-hub.mjs
 */
import { cp, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const staging = join(root, "export/sessions-hub");
const outDir = process.env.PAGES_SESSIONS_DIR
  ? resolve(process.env.PAGES_SESSIONS_DIR)
  : staging;

const src = join(root, "web/sessions/index.html");

for (const dir of new Set([staging, outDir])) {
  await mkdir(dir, { recursive: true });
  await cp(src, join(dir, "index.html"));
}

console.log(`publish-sessions-hub → ${outDir}`);
if (outDir === staging) {
  console.log("Set PAGES_SESSIONS_DIR to sync marvelus-tech.github.io/cntxt/sessions/");
}