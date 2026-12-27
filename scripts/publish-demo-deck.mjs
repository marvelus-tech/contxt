#!/usr/bin/env node
/**
 * Legacy /cntxt/demo/deck.html URL → 1992 baked deck (with favicon on this hop).
 * Does not restore the retired /cntxt/play/ interactive player.
 */
import { cp, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const staging = join(root, "export/demo-deck");
const outDir = process.env.PAGES_CNTXT_DIR
  ? resolve(process.env.PAGES_CNTXT_DIR)
  : staging;

const src = join(root, "web/demo/deck.html");

for (const dir of new Set([staging, outDir])) {
  await mkdir(join(dir, "demo"), { recursive: true });
  await cp(src, join(dir, "demo/deck.html"));
}

console.log(`publish-demo-deck → ${join(outDir, "demo/deck.html")}`);