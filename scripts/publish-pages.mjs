#!/usr/bin/env node
/**
 * One-shot publish into a marvelus-tech.github.io/cntxt checkout.
 * Does not push git; copies assets and re-bakes the 1992 demo session offline.
 *
 * Usage:
 *   npm run publish:pages
 *   PAGES_ROOT=/path/to/marvelus-tech.github.io/cntxt npm run publish:pages
 *
 * Preserves record mic-config.json tokenUrl on the Pages checkout when the repo
 * ships an empty placeholder. Never overwrites /cntxt/play/ redirect stubs via bake:play.
 */
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pagesRoot = resolve(
  process.env.PAGES_ROOT ?? join(root, "../marvelus-tech.github.io/cntxt"),
);

function run(script, args = [], extraEnv = {}) {
  const result = spawnSync("node", [join(root, script), ...args], {
    cwd: root,
    env: {
      ...process.env,
      PAGES_CNTXT_DIR: pagesRoot,
      PAGES_ROOT: pagesRoot,
      PAGES_APP_DIR: join(pagesRoot, "app"),
      PAGES_RECORD_DIR: join(pagesRoot, "sessions/record"),
      PAGES_SESSIONS_DIR: join(pagesRoot, "sessions"),
      ...extraEnv,
    },
    stdio: "inherit",
  });
  if (result.status !== 0) {
    throw new Error(`${script} ${args.join(" ")} failed`);
  }
}

console.log(`publish:pages → ${pagesRoot}`);

run("scripts/publish-landing-assets.mjs");
run("scripts/publish-app-assets.mjs");
run("scripts/publish-record-assets.mjs");
run("scripts/publish-sessions-hub.mjs");
run("scripts/publish-site-extras.mjs");
run("scripts/publish-demo-deck.mjs");

run("scripts/bake-session.mjs", [
  "--slug",
  "1992-debate",
  "--title",
  "First 1992 presidential debate (Bush, Clinton, Perot), opening segment",
  "--fixture",
  join(root, "samples/debate1992.json"),
  "--audio",
  join(root, "samples/audio/debate1992.opus"),
  "--clip",
  join(root, "samples/debate1992.clip.json"),
  "--audio-name",
  "debate1992.opus",
  "--kind",
  "demo",
]);

run("scripts/verify-published-modules.mjs", ["--root", pagesRoot]);

console.log("publish:pages complete. Commit and push marvelus-tech.github.io when ready.");