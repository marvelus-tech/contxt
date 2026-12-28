import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

import { displayPageTitle } from "../pipeline/stages.js";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

async function loadWorkspaceModule() {
  return import(pathToFileURL(resolve(repoRoot, "web/live/insight-workspace.js")).href);
}

test("sessions hub demotes upload until hosted ingest", async () => {
  const html = await readFile(resolve(repoRoot, "web/sessions/index.html"), "utf8");
  assert.doesNotMatch(html, /id="btn-upload"/);
  assert.doesNotMatch(html, /upload-input/);
  assert.match(html, /Record live/);
  assert.match(html, /Hosted audio upload is coming soon/);
  const desc = html.match(/name="description" content="([^"]+)"/)?.[1] ?? "";
  assert.ok(desc.length >= 100 && desc.length <= 160, `hub description ${desc.length}`);
});

test("record post-stop outcome and coaching", async () => {
  const html = await readFile(resolve(repoRoot, "web/record/index.html"), "utf8");
  assert.match(html, /id="session-outcome-stats"/);
  assert.match(html, /id="record-coach"/);
  assert.match(html, /btn-save-account/);
  const js = await readFile(resolve(repoRoot, "web/record/record.js"), "utf8");
  assert.match(js, /renderSessionOutcome/);
  assert.match(js, /createShareLink/);
});

test("deriveLiveStatus researching between claim and facts", async () => {
  const { deriveLiveStatus } = await loadWorkspaceModule();
  const status = deriveLiveStatus(
    {
      pages: [{ id: "p1", facts: [] }],
      timeline: [{ type: "topic-grouped", mediaMs: 1000 }],
    },
    { isLive: true, partialText: "" },
  );
  assert.equal(status.state, "researching");
});

test("displayPageTitle keeps a short complete topic title", () => {
  const title = displayPageTitle(
    "Federal Budget Deficit",
    "In 1992 the federal budget deficit was over three hundred billion dollars.",
  );
  assert.equal(title, "Federal Budget Deficit");
  assert.ok(title.length <= 56);
  assert.doesNotMatch(title, /…/);
  const spoken = displayPageTitle(
    "",
    "I think the principal issue that separates me is that 5.5 million people came together on their own and put me on the ballot.",
  );
  assert.equal(spoken, "5.5 million people came together");
  assert.doesNotMatch(spoken, /\bthat$/);
});

test("deck builder emits cntxt-top shell", async () => {
  const src = await readFile(resolve(repoRoot, "pipeline/stages.ts"), "utf8");
  assert.match(src, /cntxt-top/);
  assert.match(src, /← Workspace/);
  assert.match(src, /favicon\.svg/);
  assert.doesNotMatch(src, /Why it matters/);
});

test("share link migration and handlers", async () => {
  const sql = await readFile(resolve(repoRoot, "workers/api/migrations/0002_share_token.sql"), "utf8");
  assert.match(sql, /share_token/);
  const api = await readFile(resolve(repoRoot, "workers/api/src/index.ts"), "utf8");
  assert.ok(api.includes("publicShareMatch"));
  assert.ok(api.includes("/share-link"));
});