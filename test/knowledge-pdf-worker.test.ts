import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { Miniflare } from "miniflare";
import { buildSimplePdf } from "../pipeline/api/knowledge-pdf.js";

test("pdf.js extraction works inside the Worker runtime", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cntxt-pdf-worker-"));
  const entry = join(dir, "worker.ts");
  const pdf = buildSimplePdf(["Northwind Studio installs civic solar canopies for public buildings."]);
  const b64 = Buffer.from(pdf).toString("base64");
  await writeFile(
    entry,
    `import { extractPdfText } from ${JSON.stringify(resolve("pipeline/api/knowledge-pdf.ts"))};
const pdf = Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0));
export default {
  async fetch() {
    const result = await extractPdfText(pdf);
    return Response.json(result);
  },
};
`,
  );
  await writeFile(
    join(dir, "wrangler.jsonc"),
    JSON.stringify({
      name: "cntxt-pdf-worker-test",
      main: "worker.ts",
      compatibility_date: "2026-11-20",
      compatibility_flags: ["nodejs_compat"],
    }),
  );
  const bundled = spawnSync(
    "npx",
    ["wrangler", "deploy", "--dry-run", "--outdir", join(dir, "out"), "--config", join(dir, "wrangler.jsonc")],
    { cwd: resolve("."), encoding: "utf8", timeout: 120_000 },
  );
  assert.equal(bundled.status, 0, bundled.stderr || bundled.stdout || "wrangler bundle failed");
  const bundledScript = await readFile(join(dir, "out", "worker.js"), "utf8");
  const mf = new Miniflare({
    workers: [
      {
        config: {
          name: "pdf-extract",
          compatibilityDate: "2026-11-20",
          compatibilityFlags: ["nodejs_compat"],
          manifest: {
            mainModule: "worker.js",
            modules: {
              "worker.js": { type: "esm", contents: bundledScript },
            },
          },
        },
      },
    ],
  });
  try {
    const response = await mf.dispatchFetch("https://pdf.test/");
    const body = (await response.json()) as { error?: string; pages?: { text: string }[] };
    assert.equal(body.error, undefined, body.error ?? "worker pdf extract failed");
    assert.match(body.pages?.[0]?.text ?? "", /solar canopies/);
  } finally {
    await mf.dispose();
  }
});
