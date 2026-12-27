import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(fileURLToPath(new URL(".", import.meta.url)), "../..");

test("prepare-api-wrangler merges D1 and keeps R2 bindings", async () => {
  const tempApi = await mkdtemp(join(tmpdir(), "wrangler-api-"));
  await writeFile(
    join(tempApi, "wrangler.jsonc"),
    await readFile(join(repoRoot, "workers/api/wrangler.jsonc"), "utf8"),
  );
  await writeFile(
    join(tempApi, "wrangler.d1.jsonc"),
    JSON.stringify({
      d1_databases: [
        {
          binding: "DB",
          database_name: "contxt-api",
          database_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
          migrations_dir: "migrations",
        },
      ],
    }),
  );
  const mergedOut = join(tempApi, "wrangler.merged.jsonc");

  const result = spawnSync("node", [join(repoRoot, "scripts/prepare-api-wrangler.mjs")], {
    cwd: repoRoot,
    env: {
      ...process.env,
      CNTXT_WRANGLER_API_DIR: tempApi,
      CNTXT_WRANGLER_MERGED_OUT: mergedOut,
    },
    encoding: "utf8",
  });
  if (result.status !== 0) {
    assert.fail(result.stderr || result.stdout || "prepare script failed");
  }

  const merged = JSON.parse(await readFile(mergedOut, "utf8"));
  assert.equal(merged.d1_databases?.[0]?.database_id, "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
  assert.ok(
    (merged.r2_buckets ?? []).some((b: { bucket_name?: string }) => b.bucket_name === "contxt-snapshots"),
  );

  await rm(tempApi, { recursive: true, force: true });
});