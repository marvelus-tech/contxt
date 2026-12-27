#!/usr/bin/env node
/**
 * Resolve static ES module graphs under a published cntxt tree; optional HTTP smoke against a base URL.
 *
 * Usage:
 *   node scripts/verify-published-modules.mjs --root export/pages-smoke/cntxt
 *   node scripts/verify-published-modules.mjs --root /path/to/cntxt --http-base http://127.0.0.1:4173/cntxt
 */
import { access, readFile, readdir } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, join, resolve } from "node:path";
const IMPORT_RE =
  /(?:import\s+(?:[\s\S]*?)\s+from\s+|import\s*\(\s*)["']([^"']+)["']/g;
const AUTH_PATH_RE = /(?:apiConfigPath|signInPath):\s*["']([^"']+)["']/g;

function parseArgs(argv) {
  let root = "";
  let httpBase = "";
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--root") root = resolve(argv[++i] ?? "");
    else if (a === "--http-base") httpBase = (argv[++i] ?? "").replace(/\/$/, "");
    else if (a === "--help" || a === "-h") {
      console.log("verify-published-modules --root <cntxt-dir> [--http-base <url>]");
      process.exit(0);
    }
  }
  if (!root) throw new Error("--root is required");
  return { root, httpBase };
}

async function exists(path) {
  try {
    await access(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function moduleSpecifierToPath(cntxtRoot, fromFile, specifier) {
  if (!specifier.startsWith(".") && !specifier.startsWith("/")) {
    return null;
  }
  const base = specifier.startsWith("/")
    ? join(cntxtRoot, specifier.replace(/^\//, ""))
    : resolve(dirname(fromFile), specifier);
  return base;
}

async function collectModuleGraph(cntxtRoot, entryFiles) {
  const queue = [...entryFiles];
  const seen = new Set();
  const missing = [];

  while (queue.length) {
    const file = queue.pop();
    if (!file || seen.has(file)) continue;
    seen.add(file);
    if (!(await exists(file))) {
      missing.push(file);
      continue;
    }
    if (!file.endsWith(".js")) continue;
    const text = await readFile(file, "utf8");
    for (const match of text.matchAll(IMPORT_RE)) {
      const spec = match[1];
      if (!spec || (!spec.startsWith(".") && !spec.startsWith("/"))) continue;
      const resolved = moduleSpecifierToPath(cntxtRoot, file, spec);
      if (!resolved) continue;
      queue.push(resolved);
    }
  }
  return { seen, missing };
}

function collectAuthPathsFromSource(text) {
  const paths = [];
  for (const match of text.matchAll(AUTH_PATH_RE)) {
    if (match[1]) paths.push(match[1]);
  }
  return paths;
}

async function collectAuthPathsForHtml(cntxtRoot, htmlPath, moduleFiles, missingAuth) {
  const html = await readFile(htmlPath, "utf8");
  const pageDir = dirname(htmlPath);
  const queue = [];

  for (const spec of collectAuthPathsFromSource(html)) {
    const target = resolve(pageDir, spec);
    if (!(await exists(target))) missingAuth.push(`${htmlPath} → ${spec}`);
  }

  for (const match of html.matchAll(/<script[^>]+src=["']([^"']+)["']/g)) {
    const src = match[1];
    if (!src || src.startsWith("http")) continue;
    queue.push(resolve(pageDir, src));
  }

  const { seen } = await collectModuleGraph(cntxtRoot, queue);
  for (const file of seen) {
    if (!file.endsWith(".js")) continue;
    const text = await readFile(file, "utf8");
    for (const spec of collectAuthPathsFromSource(text)) {
      const fromDir = dirname(file);
      const target = resolve(fromDir, spec);
      if (!(await exists(target))) missingAuth.push(`${file} → ${spec}`);
    }
  }
}

async function assertNoStaleAuthInBakedSessions(cntxtRoot) {
  const sessionsDir = join(cntxtRoot, "sessions");
  let entries;
  try {
    entries = await readdir(sessionsDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === "record" || entry.name === "help") continue;
    for (const stale of ["auth-gate.js", "account-chip.js"]) {
      const path = join(sessionsDir, entry.name, stale);
      if (await exists(path)) {
        throw new Error(
          `Stale ${stale} in baked session ${entry.name}/ (use sessions/${stale} instead)`,
        );
      }
    }
  }
}

const { root, httpBase } = parseArgs(process.argv);

const entryCandidates = [
  join(root, "sessions/record/record.js"),
  join(root, "sessions/1992-debate/session.js"),
  join(root, "sessions/auth-gate.js"),
  join(root, "sessions/account-chip.js"),
  join(root, "auth-gate.js"),
];

const entries = [];
for (const file of entryCandidates) {
  if (await exists(file)) entries.push(file);
}

const { seen, missing } = await collectModuleGraph(root, entries);
if (missing.length) {
  throw new Error(`Missing published modules:\n${missing.join("\n")}`);
}

for (const file of seen) {
  if (file.endsWith("auth-gate.js") || file.endsWith("account-chip.js")) {
    const text = await readFile(file, "utf8");
    const dir = dirname(file).replace(root, "").replace(/\\/g, "/");
    if (dir.endsWith("/sessions") && /from "\.\/app\/api-client\.js"/.test(text)) {
      throw new Error(
        `${file} must import ../app/api-client.js on Pages, not ./app/api-client.js`,
      );
    }
  }
}

const authHtmlCandidates = [
  join(root, "sessions/index.html"),
  join(root, "sessions/record/index.html"),
  join(root, "sessions/1992-debate/index.html"),
];

const missingAuth = [];
for (const htmlPath of authHtmlCandidates) {
  if (await exists(htmlPath)) {
    await collectAuthPathsForHtml(root, htmlPath, seen, missingAuth);
  }
}

if (missingAuth.length) {
  throw new Error(
    `Auth path targets missing on disk:\n${missingAuth.join("\n")}`,
  );
}

await assertNoStaleAuthInBakedSessions(root);

if (httpBase) {
  const routes = [
    "/sessions/record/",
    "/sessions/1992-debate/",
    "/sessions/1992-debate/deck.html",
  ];
  for (const path of routes) {
    const url = `${httpBase}${path}`;
    const res = await fetch(url, { redirect: "follow" });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    const html = await res.text();
    const scripts = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/g)].map(
      (m) => m[1],
    );
    for (const src of scripts) {
      if (src.startsWith("http")) continue;
      const assetUrl = new URL(src, url).href;
      const assetRes = await fetch(assetUrl);
      if (!assetRes.ok) {
        throw new Error(`HTTP ${assetRes.status} for module asset ${assetUrl}`);
      }
    }
  }
}

console.log(
  `verify-published-modules ok root=${root} modules=${seen.size}${httpBase ? ` http=${httpBase}` : ""}`,
);