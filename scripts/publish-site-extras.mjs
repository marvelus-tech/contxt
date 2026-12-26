#!/usr/bin/env node
/**
 * Copy site-level agent bundle and llms.txt into the github.io cntxt/ root.
 *
 * Usage:
 *   npm run build && npm run publish:site-extras
 *   PAGES_CNTXT_DIR=/path/to/marvelus-tech.github.io/cntxt node scripts/publish-site-extras.mjs
 */
import { cp, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const staging = join(root, "export/site-extras");
const outDir = process.env.PAGES_CNTXT_DIR
  ? resolve(process.env.PAGES_CNTXT_DIR)
  : staging;

const agentBundle = join(root, "web/agent/cntxt-agent.js");
const siteLlms = join(root, "web/site/llms.txt");

for (const dir of new Set([staging, outDir])) {
  await mkdir(join(dir, "agent"), { recursive: true });
  await cp(agentBundle, join(dir, "agent/cntxt-agent.js"));
  await cp(siteLlms, join(dir, "llms.txt"));
}

console.log(`publish-site-extras → ${outDir} (agent/, llms.txt)`);
if (outDir === staging) {
  console.log("Set PAGES_CNTXT_DIR to sync marvelus-tech.github.io/cntxt/");
}