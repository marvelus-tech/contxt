#!/usr/bin/env node
/**
 * Build a minimal published cntxt tree in a temp dir, verify ES modules, optionally HTTP-smoke a static server.
 *
 * Usage:
 *   npm run build && node scripts/smoke-published-routes.mjs
 *   SMOKE_HTTP=1 node scripts/smoke-published-routes.mjs
 */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { spawn, spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const smokeRoot = await mkdtemp(join(tmpdir(), "contxt-smoke-"));
const cntxtRoot = join(smokeRoot, "cntxt");
const recordDir = join(cntxtRoot, "sessions/record");
const appDir = join(cntxtRoot, "app");

function runNode(script, args = [], env = {}) {
  const result = spawnSync("node", [join(root, script), ...args], {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `${script} failed`);
  }
  return result.stdout;
}

try {
  await mkdir(appDir, { recursive: true });

  runNode("scripts/publish-app-assets.mjs", [], { PAGES_APP_DIR: appDir });
  runNode("scripts/publish-record-assets.mjs", [], { PAGES_RECORD_DIR: recordDir });
  runNode(
    "scripts/bake-session.mjs",
    [
      "--slug",
      "1992-debate",
      "--title",
      "1992 demo smoke",
      "--audio-name",
      "debate1992.opus",
    ],
    { PAGES_ROOT: cntxtRoot },
  );

  runNode("scripts/verify-published-modules.mjs", ["--root", cntxtRoot]);

  if (process.env.SMOKE_HTTP === "1") {
    const port = 4173 + Math.floor(Math.random() * 200);
    const server = spawn("npx", ["--yes", "serve", smokeRoot, "-l", String(port)], {
      stdio: "ignore",
    });
    await new Promise((r) => setTimeout(r, 1500));
    try {
      runNode("scripts/verify-published-modules.mjs", [
        "--root",
        cntxtRoot,
        "--http-base",
        `http://127.0.0.1:${port}/cntxt`,
      ]);
    } finally {
      server.kill("SIGTERM");
    }
  }

  console.log(`smoke-published-routes ok → ${cntxtRoot}`);
} finally {
  await rm(smokeRoot, { recursive: true, force: true });
}