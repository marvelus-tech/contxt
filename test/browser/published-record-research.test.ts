/**
 * Published cntxt/sessions/record: OAuth handoff + live research sends bearer.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import test from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

function ensurePlaywright(): void {
  const check = spawnSync("npx", ["playwright", "--version"], { cwd: root, encoding: "utf8" });
  if (check.status !== 0) throw new Error("Playwright required: npm i -D @playwright/test && npx playwright install chromium");
}

function runNode(script: string, args: string[] = [], env: Record<string, string> = {}) {
  const result = spawnSync("node", [join(root, script), ...args], {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `${script} failed`);
  }
}

test(
  "published record return path exchanges handoff and research uses bearer",
  { timeout: 300_000 },
  async () => {
    ensurePlaywright();
    spawnSync("npm", ["run", "build"], { cwd: root, encoding: "utf8", stdio: "pipe" });

    const smokeRoot = await mkdtemp(join(tmpdir(), "cntxt-pub-auth-"));
    const cntxtRoot = join(smokeRoot, "cntxt");
    const recordDir = join(cntxtRoot, "sessions/record");
    const appDir = join(cntxtRoot, "app");
    await mkdir(appDir, { recursive: true });

    runNode("scripts/publish-app-assets.mjs", [], { PAGES_APP_DIR: appDir });
    runNode("scripts/publish-record-assets.mjs", [], { PAGES_RECORD_DIR: recordDir });

    const exchangeCodes = new Map<string, { token: string }>();
    let apiPort = 0;
    let lastResearchAuth: string | null = null;

    let staticPort = 0;

    const api = createServer((req, res) => {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${apiPort}`);
      const origin = req.headers.origin ?? "";
      const cors = {
        "access-control-allow-origin":
          origin.startsWith("http://127.0.0.1:") ? origin : `http://127.0.0.1:${staticPort}`,
        vary: "Origin",
        "content-type": "application/json; charset=utf-8",
      };
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          ...cors,
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "content-type, authorization",
        });
        res.end();
        return;
      }
      if (url.pathname === "/auth/session/exchange" && req.method === "POST") {
        let raw = "";
        req.on("data", (c) => {
          raw += c;
        });
        req.on("end", () => {
          const body = JSON.parse(raw || "{}") as { code?: string };
          const entry = body.code ? exchangeCodes.get(body.code) : undefined;
          if (!entry) {
            res.writeHead(400, cors);
            res.end(JSON.stringify({ error: "Invalid or expired code." }));
            return;
          }
          exchangeCodes.delete(body.code!);
          res.writeHead(200, cors);
          res.end(JSON.stringify({ ok: true, sessionToken: entry.token }));
        });
        return;
      }
      if (url.pathname === "/api/me" && req.method === "GET") {
        const auth = req.headers.authorization ?? "";
        res.writeHead(200, cors);
        res.end(JSON.stringify({ authenticated: /^Bearer\s+valid\./i.test(auth) }));
        return;
      }
      if (url.pathname === "/api/mic/token" && req.method === "GET") {
        res.writeHead(200, cors);
        res.end(JSON.stringify({ access_token: "test-mic-token" }));
        return;
      }
      if (url.pathname === "/api/research" && req.method === "POST") {
        lastResearchAuth = req.headers.authorization ?? "";
        res.writeHead(200, cors);
        res.end(JSON.stringify({ facts: [] }));
        return;
      }
      res.writeHead(404, cors);
      res.end(JSON.stringify({ error: "not found" }));
    });

    await new Promise<void>((resolve) => {
      api.listen(0, "127.0.0.1", () => {
        apiPort = (api.address() as { port: number }).port;
        resolve();
      });
    });

    const apiBase = `http://127.0.0.1:${apiPort}`;
    const apiConfig = JSON.stringify({ apiBaseUrl: apiBase }, null, 2);
    await writeConfig(appDir, recordDir, apiConfig, apiBase);

    const port = 4400 + Math.floor(Math.random() * 200);
    staticPort = port;
    const server = spawn("npx", ["--yes", "serve", smokeRoot, "-l", String(port)], {
      stdio: "ignore",
    });
    await new Promise((r) => setTimeout(r, 2000));

    const { chromium } = await import("@playwright/test");
    const browser = await chromium.launch();
    const page = await browser.newPage();
    try {
      const code = "pub-exchange-code";
      exchangeCodes.set(code, { token: "valid.session-token" });
      const recordUrl = `http://127.0.0.1:${port}/cntxt/sessions/record/?cntxt_exchange=${code}`;
      await page.goto(recordUrl, { waitUntil: "networkidle" });

      const me = await page.evaluate(async (base) => {
        const key = `cntxt_session_bearer:${base}`;
        const token = localStorage.getItem(key);
        const res = await fetch(`${base}/api/me`, {
          headers: token ? { authorization: `Bearer ${token}` } : {},
          credentials: "omit",
        });
        return { token: Boolean(token), me: await res.json() };
      }, apiBase);
      assert.equal(me.token, true);
      assert.equal(me.me.authenticated, true);

      await page.evaluate(async (base) => {
        const key = `cntxt_session_bearer:${base}`;
        const token = localStorage.getItem(key) ?? "";
        await fetch(`${base}/api/research`, {
          method: "POST",
          credentials: "omit",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({ text: "test claim", topicTitle: "Test" }),
        });
      }, apiBase);

      assert.match(lastResearchAuth ?? "", /^Bearer valid\.session-token$/i);

      const micEngine = await readFile(join(root, "web/play/mic-engine.js"), "utf8");
      assert.match(micEngine, /credentials:\s*"omit"/);
      const publishedMic = await readFile(join(recordDir, "mic.js"), "utf8");
      assert.match(publishedMic, /authenticatedFetch/);
    } finally {
      await browser.close();
      server.kill("SIGTERM");
      await new Promise<void>((r) => api.close(() => r()));
      await rm(smokeRoot, { recursive: true, force: true });
    }
  },
);

async function writeConfig(
  appDir: string,
  recordDir: string,
  apiConfig: string,
  apiBase: string,
) {
  const { writeFile } = await import("node:fs/promises");
  await writeFile(join(appDir, "api-config.json"), apiConfig);
  await writeFile(join(recordDir, "api-config.json"), apiConfig);
  await writeFile(
    join(recordDir, "mic-config.json"),
    JSON.stringify({ tokenUrl: `${apiBase}/api/mic/token` }, null, 2),
  );
}