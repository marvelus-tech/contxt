/**
 * Copy auth-gate.js and account-chip.js for GitHub Pages with correct api-client import paths.
 */
import { readFile, writeFile, mkdir, cp } from "node:fs/promises";
import { join } from "node:path";

const MODULE_NAMES = ["auth-gate.js", "account-chip.js"];
const IMPORT_RE = /from "\.\/app\/api-client\.js"/g;

function rewriteApiClientImport(source, apiClientImport) {
  const next = source.replace(IMPORT_RE, `from "${apiClientImport}"`);
  if (!next.includes(apiClientImport)) {
    throw new Error(
      `Expected to rewrite api-client import to "${apiClientImport}"`,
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
      rewriteApiClientImport(raw, "./app/api-client.js"),
    );
    if (sessionsDir) {
      await mkdir(sessionsDir, { recursive: true });
      await writeFile(
        join(sessionsDir, file),
        rewriteApiClientImport(raw, "../app/api-client.js"),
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