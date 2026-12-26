import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

test("publish-record rewrites sessions auth modules to ../app/api-client.js", async () => {
  const smokeRoot = await mkdtemp(join(tmpdir(), "contxt-publish-test-"));
  const cntxtRoot = join(smokeRoot, "cntxt");
  const recordDir = join(cntxtRoot, "sessions/record");
  const appDir = join(cntxtRoot, "app");
  try {
    const publishApp = spawnSync(
      "node",
      [resolve("scripts/publish-app-assets.mjs")],
      { env: { ...process.env, PAGES_APP_DIR: appDir }, encoding: "utf8" },
    );
    assert.equal(publishApp.status, 0, publishApp.stderr);

    const publishRecord = spawnSync(
      "node",
      [resolve("scripts/publish-record-assets.mjs")],
      { env: { ...process.env, PAGES_RECORD_DIR: recordDir }, encoding: "utf8" },
    );
    assert.equal(publishRecord.status, 0, publishRecord.stderr);

    const sessionsGate = await readFile(
      join(cntxtRoot, "sessions/auth-gate.js"),
      "utf8",
    );
    assert.match(sessionsGate, /from "\.\.\/app\/api-client\.js"/);
    assert.doesNotMatch(sessionsGate, /from "\.\/app\/api-client\.js"/);

    const cntxtGate = await readFile(join(cntxtRoot, "auth-gate.js"), "utf8");
    assert.match(cntxtGate, /from "\.\/app\/api-client\.js"/);

    const verify = spawnSync(
      "node",
      [resolve("scripts/verify-published-modules.mjs"), "--root", cntxtRoot],
      { encoding: "utf8" },
    );
    assert.equal(verify.status, 0, verify.stderr || verify.stdout);
  } finally {
    await rm(smokeRoot, { recursive: true, force: true });
  }
});

test("record dock keeps mic ring in a square control wrap", async () => {
  const html = await readFile(resolve("web/record/index.html"), "utf8");
  assert.match(
    html,
    /record-control-wrap--labeled[\s\S]*<div class="record-control-wrap">[\s\S]*btn-mic/,
  );
  assert.doesNotMatch(
    html,
    /record-control-wrap record-control-wrap--labeled/,
  );
});