#!/usr/bin/env node
/**
 * Merge workers/api/wrangler.jsonc + wrangler.d1.jsonc into one deployable config.
 *
 * Usage:
 *   node scripts/guard-api-deploy.mjs
 *   node scripts/prepare-api-wrangler.mjs
 *   cd workers/api && npx wrangler deploy --config wrangler.merged.jsonc
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const apiDir = process.env.CNTXT_WRANGLER_API_DIR
  ? resolve(process.env.CNTXT_WRANGLER_API_DIR)
  : join(root, "workers/api");
const outPath = process.env.CNTXT_WRANGLER_MERGED_OUT
  ? resolve(process.env.CNTXT_WRANGLER_MERGED_OUT)
  : join(apiDir, "wrangler.merged.jsonc");

function stripJsoncComments(raw) {
  return raw
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
}

async function parseJsonc(path) {
  const raw = await readFile(path, "utf8");
  return JSON.parse(stripJsoncComments(raw));
}

const base = await parseJsonc(join(apiDir, "wrangler.jsonc"));
const d1Overlay = JSON.parse(await readFile(join(apiDir, "wrangler.d1.jsonc"), "utf8"));

const merged = {
  ...base,
  d1_databases: d1Overlay.d1_databases ?? base.d1_databases,
};

if (!merged.d1_databases?.length) {
  console.error("prepare-api-wrangler: missing d1_databases in merged config.");
  process.exit(1);
}
if (!merged.r2_buckets?.length) {
  console.error("prepare-api-wrangler: missing r2_buckets in merged config.");
  process.exit(1);
}

await writeFile(outPath, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
console.log(`prepare-api-wrangler: wrote ${outPath}`);