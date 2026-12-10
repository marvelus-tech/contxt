import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

async function loadWorkspaceModule() {
  return import(pathToFileURL(resolve(repoRoot, "web/live/insight-workspace.js")).href);
}

async function readText(name: string): Promise<string> {
  return readFile(resolve(repoRoot, name), "utf8");
}

test("record page includes heard-now transport line", async () => {
  const html = await readText("web/record/index.html");
  assert.match(html, /id="heard-now"/);
  assert.match(html, /class="[^"]*heard-now/);
});

test("deriveLiveStatus covers hearing and research skip states", async () => {
  const { deriveLiveStatus } = await loadWorkspaceModule();
  const empty = deriveLiveStatus(null, { isLive: true, partialText: "" });
  assert.equal(empty.state, "waitingSentence");

  const hearing = deriveLiveStatus(
    { pages: [], timeline: [] },
    { isLive: true, partialText: "Penguins live in Antarctica" },
  );
  assert.equal(hearing.state, "hearing");
  assert.equal(hearing.partial, "Penguins live in Antarctica");

  const noMatch = deriveLiveStatus(
    {
      pages: [],
      timeline: [{ type: "research-no-relevant-hit", mediaMs: 1200, detail: "No on-topic Wikipedia match" }],
    },
    { isLive: true, partialText: "" },
  );
  assert.equal(noMatch.state, "noMatch");

  const researching = deriveLiveStatus(
    {
      pages: [{ id: "p1", facts: [] }],
      timeline: [{ type: "topic-grouped", mediaMs: 1000 }],
    },
    { isLive: true, partialText: "" },
  );
  assert.equal(researching.state, "researching");

  const skipped = deriveLiveStatus(
    {
      pages: [],
      timeline: [{ type: "claim-not-checkable", mediaMs: 800, detail: "greeting" }],
    },
    { isLive: true, partialText: "" },
  );
  assert.equal(skipped.state, "skipped");
});

test("insight workspace lists research skip feed types", async () => {
  const workspace = await readText("web/live/insight-workspace.js");
  assert.match(workspace, /research-no-relevant-hit/);
  assert.match(workspace, /research-skipped-empty-query/);
  assert.match(workspace, /export function deriveLiveStatus/);
  assert.match(workspace, /"No match"/);
  assert.match(workspace, /"No query"/);
});