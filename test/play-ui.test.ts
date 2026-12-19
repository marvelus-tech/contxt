import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

async function readPlay(name: string): Promise<string> {
  return readFile(resolve(name), "utf8");
}

test("legacy play index redirects to cntxt record with corrected canonical", async () => {
  const html = await readPlay("web/play/index.html");
  assert.equal(html.includes("\u2014") || html.includes("\u2013"), false);
  assert.match(html, /rel="canonical" href="https:\/\/marvelus-tech\.github\.io\/cntxt\/sessions\/record\/"/);
  assert.match(html, /http-equiv="refresh" content="0;url=\/cntxt\/sessions\/record\/"/);
  assert.match(html, /href="\/cntxt\/sessions\/record\/"/);
  const desc = html.match(/name="description" content="([^"]+)"/)?.[1] ?? "";
  assert.ok(desc.length >= 110 && desc.length <= 160, `description length ${desc.length}`);
  assert.doesNotMatch(html, /contxt\/play/);
  assert.doesNotMatch(html, /src="play\.js"/);
});

test("legacy play deck redirects away from contxt play path", async () => {
  const html = await readPlay("web/play/deck.html");
  assert.match(html, /\/cntxt\/sessions\/record\//);
  assert.doesNotMatch(html, /contxt\/play\/deck/);
});

test("play asset bundle still ships for mic bundling", async () => {
  for (const asset of ["play.js", "play.css", "ingest.js", "mic.js", "mic-engine.js", "mic-worklet.js", "mic-config.json"]) {
    await readPlay(`web/play/${asset}`);
  }
});