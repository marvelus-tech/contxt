#!/usr/bin/env node
/**
 * Copy CNTXT landing page for GitHub Pages (cntxt/index.html + wave scripts).
 *
 * Usage:
 *   npm run publish:landing
 *   PAGES_CNTXT_DIR=/path/to/marvelus-tech.github.io/cntxt node scripts/publish-landing-assets.mjs
 */
import { cp, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { copyAuthModulesToCntxtRoot } from "./lib/auth-module-publish.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const staging = join(root, "export/landing-pages");
const outDir = process.env.PAGES_CNTXT_DIR
  ? resolve(process.env.PAGES_CNTXT_DIR)
  : staging;

const fromLanding = join(root, "web/landing");
const fromWeb = join(root, "web");
const fromSeo = join(root, "web/seo");
const fromFaq = join(root, "web/faq");
const footerJs = join(root, "web/footer.js");
const landingFiles = ["index.html", "wave-mask.js", "field.js", "hero-hub.js", "hero-cycle.js", "team-assemble.js"];
const siteRootFiles = ["shared.css", "favicon.svg", "favicon.ico", "shell.js", "nav.js"];

async function copyFaqBundle(destRoot) {
  await cp(fromFaq, join(destRoot, "faq"), { recursive: true });
}

for (const dir of new Set([staging, outDir])) {
  await mkdir(dir, { recursive: true });
  for (const file of landingFiles) {
    await cp(join(fromLanding, file), join(dir, file));
  }
  await cp(join(fromLanding, "assets"), join(dir, "assets"), { recursive: true });
  for (const file of siteRootFiles) {
    await cp(join(fromWeb, file), join(dir, file));
  }
  await mkdir(join(dir, "fonts"), { recursive: true });
  for (const font of [
    "inter-latin-wght-normal.woff2",
    "newsreader-latin-wght-normal.woff2",
    "ibm-plex-mono-latin-400-normal.woff2",
    "ibm-plex-mono-latin-500-normal.woff2",
    "anton-latin-400-normal.woff2",
  ]) {
    await cp(join(fromWeb, "fonts", font), join(dir, "fonts", font));
  }
  await copyFaqBundle(dir);
  await cp(footerJs, join(dir, "footer.js"));
  await cp(join(fromWeb, "api-friendly.js"), join(dir, "api-friendly.js"));
  await copyAuthModulesToCntxtRoot(fromWeb, dir);
  await cp(join(fromSeo, "sitemap-cntxt.xml"), join(dir, "sitemap.xml"));
  await mkdir(join(dir, "agent"), { recursive: true });
  await cp(join(root, "web/agent/cntxt-agent.js"), join(dir, "agent/cntxt-agent.js"));
  await cp(join(root, "web/site/llms.txt"), join(dir, "llms.txt"));
}

console.log(`publish-landing-assets → ${outDir}`);
if (outDir === staging) {
  console.log("Set PAGES_CNTXT_DIR to sync marvelus-tech.github.io/cntxt/");
  console.log("Hero stills stay in cntxt/assets/hero/ on github.io (not copied by this script).");
}