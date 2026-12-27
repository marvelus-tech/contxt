import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import test from "node:test";

test("publish-demo-deck ships favicon links without bake:play", async () => {
  const staging = join(resolve("."), "export/demo-deck");
  const publish = spawnSync(
    "node",
    [resolve("scripts/publish-demo-deck.mjs")],
    {
      env: { ...process.env, PAGES_CNTXT_DIR: staging },
      encoding: "utf8",
    },
  );
  assert.equal(publish.status, 0, publish.stderr || publish.stdout);

  const html = await readFile(join(staging, "demo/deck.html"), "utf8");
  assert.match(html, /href="\.\.\/favicon\.svg"/);
  assert.match(html, /rel="icon"/);
  assert.match(html, /sessions\/1992-debate\/deck\.html/);

  const publishPages = await readFile(resolve("scripts/publish-pages.mjs"), "utf8");
  assert.match(publishPages, /publish-demo-deck\.mjs/);
  assert.doesNotMatch(publishPages, /run\([^)]*bake-play-demo/);
});