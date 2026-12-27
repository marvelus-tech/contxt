#!/usr/bin/env node
/**
 * Verifies merged contxt-api wrangler config includes D1 and R2 bindings.
 * Runs wrangler deploy --dry-run when wrangler.d1.jsonc exists.
 */
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const apiDir = join(root, "workers/api");
const mergedPath = join(apiDir, "wrangler.merged.jsonc");

const merged = JSON.parse(await readFile(mergedPath, "utf8"));
const d1Ids = (merged.d1_databases ?? []).map((row) => row.database_id).filter(Boolean);
const r2Names = (merged.r2_buckets ?? []).map((row) => row.bucket_name).filter(Boolean);

if (!d1Ids.length) {
  console.error("verify-api-wrangler: no D1 database_id in merged config");
  process.exit(1);
}
if (!r2Names.length) {
  console.error("verify-api-wrangler: no R2 bucket in merged config");
  process.exit(1);
}

const dry = spawnSync(
  "npx",
  ["wrangler", "deploy", "--dry-run", "--config", mergedPath],
  { cwd: apiDir, encoding: "utf8" },
);

if (dry.status !== 0) {
  console.error(dry.stderr || dry.stdout || "wrangler dry-run failed");
  process.exit(dry.status ?? 1);
}

const out = `${dry.stdout}\n${dry.stderr}`;
if (!out.includes("contxt-api") && !out.toLowerCase().includes("dry-run")) {
  console.error("verify-api-wrangler: unexpected dry-run output");
  process.exit(1);
}

console.log(
  `verify-api-wrangler: ok (d1=${d1Ids.join(",")}, r2=${r2Names.join(",")})`,
);