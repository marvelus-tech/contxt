#!/usr/bin/env node
/**
 * Refuse deploy when D1 database_id is missing or still the template placeholder.
 *
 * Usage (from workers/api):
 *   node ../../scripts/guard-api-deploy.mjs
 *   node ../../scripts/prepare-api-wrangler.mjs
 *   npx wrangler deploy --config wrangler.merged.jsonc
 *
 * Production: copy wrangler.d1.jsonc.example to wrangler.d1.jsonc with the real id.
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PLACEHOLDER = "00000000-0000-0000-0000-000000000001";
const apiDir = join(dirname(fileURLToPath(import.meta.url)), "../workers/api");

function collectDatabaseIds(config) {
  const ids = [];
  for (const row of config.d1_databases ?? []) {
    if (row?.database_id) ids.push(String(row.database_id));
  }
  return ids;
}

const mainJsonc = await readFile(join(apiDir, "wrangler.jsonc"), "utf8");
if (mainJsonc.includes(PLACEHOLDER)) {
  console.error(
    "contxt-api deploy blocked: wrangler.jsonc still contains the template database_id.",
  );
  process.exit(1);
}

let overlay;
try {
  overlay = JSON.parse(await readFile(join(apiDir, "wrangler.d1.jsonc"), "utf8"));
} catch (err) {
  if (err?.code === "ENOENT") {
    console.error(
      "contxt-api deploy blocked: missing workers/api/wrangler.d1.jsonc.\n" +
        "Copy wrangler.d1.jsonc.example and set database_id from `wrangler d1 list`.",
    );
    process.exit(1);
  }
  console.error("contxt-api deploy blocked: wrangler.d1.jsonc is not valid JSON.");
  process.exit(1);
}

const ids = collectDatabaseIds(overlay);
if (ids.length === 0) {
  console.error("contxt-api deploy blocked: wrangler.d1.jsonc has no database_id.");
  process.exit(1);
}
if (ids.some((id) => id === PLACEHOLDER || id.startsWith("REPLACE_"))) {
  console.error(
    "contxt-api deploy blocked: database_id in wrangler.d1.jsonc is still a placeholder.",
  );
  process.exit(1);
}

console.log("guard-api-deploy: D1 database_id looks configured.");