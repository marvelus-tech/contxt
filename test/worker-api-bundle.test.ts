import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import test from "node:test";

test("contxt-api worker dry-run bundles research stack for Cloudflare runtime", async () => {
  const dry = spawnSync(
    "npx",
    ["wrangler", "deploy", "--dry-run", "--config", "workers/api/wrangler.jsonc"],
    { cwd: resolve("."), encoding: "utf8", timeout: 120_000 },
  );
  assert.equal(
    dry.status,
    0,
    [dry.stderr, dry.stdout].filter(Boolean).join("\n") || "wrangler dry-run failed",
  );
  assert.match(`${dry.stdout}\n${dry.stderr}`, /Total Upload:/);
  const api = await readFile(resolve("workers/api/src/index.ts"), "utf8");
  assert.match(api, /researchLiveClaim/);
  const liveResearch = await readFile(resolve("pipeline/api/live-research.ts"), "utf8");
  assert.match(liveResearch, /CompositeResearcher/);
});

test("worker research route is account-gated and per-user rate limited", async () => {
  const api = await readFile(resolve("workers/api/src/index.ts"), "utf8");
  assert.match(api, /assertResearchAccess/);
  assert.match(api, /research:\$\{access\.user\.id\}/);
  assert.doesNotMatch(
    api,
    /researchLimiter\.allow\(`research:\$\{clientKey\(request\)\}`\)/,
  );
});