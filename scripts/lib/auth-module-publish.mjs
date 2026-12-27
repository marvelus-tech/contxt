/**
 * Copy auth-gate.js and account-chip.js for GitHub Pages with correct api-client import paths.
 */
import { readFile, writeFile, mkdir, cp } from "node:fs/promises";
import { join } from "node:path";

const MODULE_NAMES = ["auth-gate.js", "account-chip.js"];
const API_CLIENT_IMPORT_RE = /from "\.\/app\/api-client\.js"/g;
const API_SESSION_IMPORT_RE = /from "\.\/app\/api-session\.js"/g;

function rewriteAppImports(source, apiClientImport, apiSessionImport) {
  let next = source.replace(API_CLIENT_IMPORT_RE, `from "${apiClientImport}"`);
  if (!next.includes(apiClientImport)) {
    throw new Error(
      `Expected to rewrite api-client import to "${apiClientImport}"`,
    );
  }
  next = next.replace(API_SESSION_IMPORT_RE, `from "${apiSessionImport}"`);
  if (source.includes("./app/api-session.js") && !next.includes(apiSessionImport)) {
    throw new Error(
      `Expected to rewrite api-session import to "${apiSessionImport}"`,
    );
  }
  return next;
}

/**
 * @param {{ webRoot: string; cntxtRoot: string; sessionsDir?: string }} opts
 */
export async function syncPublishedAuthModules({ webRoot, cntxtRoot, sessionsDir }) {
  await mkdir(cntxtRoot, { recursive: true });
  for (const file of MODULE_NAMES) {
    const raw = await readFile(join(webRoot, file), "utf8");
    await writeFile(
      join(cntxtRoot, file),
      rewriteAppImports(raw, "./app/api-client.js", "./app/api-session.js"),
    );
    if (sessionsDir) {
      await mkdir(sessionsDir, { recursive: true });
      await writeFile(
        join(sessionsDir, file),
        rewriteAppImports(raw, "../app/api-client.js", "../app/api-session.js"),
      );
    }
  }
}

/**
 * Shallow copy when source already targets cntxt root (./app/api-client.js).
 * @param {string} webRoot
 * @param {string} cntxtRoot
 */
export async function copyAuthModulesToCntxtRoot(webRoot, cntxtRoot) {
  await mkdir(cntxtRoot, { recursive: true });
  for (const file of MODULE_NAMES) {
    await cp(join(webRoot, file), join(cntxtRoot, file));
  }
}