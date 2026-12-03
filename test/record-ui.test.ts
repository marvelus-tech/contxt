import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

async function readRecord(name: string): Promise<string> {
  return readFile(resolve(name), "utf8");
}

test("record page has unique SEO, no em dashes, and flat deploy imports", async () => {
  const html = await readRecord("web/record/index.html");
  assert.equal(html.includes("\u2014") || html.includes("\u2013"), false);
  const desc = html.match(/name="description" content="([^"]+)"/)?.[1] ?? "";
  assert.ok(desc.length >= 100 && desc.length <= 160, `description length ${desc.length}`);
  assert.match(html, /id="workspace"/);
  assert.match(html, /id="insight-stage"/);
  assert.match(html, /insight-deck/);
  assert.match(html, /record-dock/);
  assert.match(html, /record-button/);
  assert.match(html, /speech-teaser/);
  assert.match(html, /id="btn-timeline"/);
  assert.match(html, /Moments in this session/);
  assert.match(html, /record-dock--instrument/);
  assert.match(html, /id="record-spectrum"/);
  assert.match(html, /record-spectrum__cols/);
  assert.match(html, /record-dock__transport/);
  assert.match(html, /id="heard-now"/);
  assert.doesNotMatch(html, /record-dock__bars/);
  assert.doesNotMatch(html, /record-level-bars/);
  assert.doesNotMatch(html, />\s*Timeline\s*</);
  assert.match(html, /href="session\.css"/);
  assert.match(html, /id="btn-mic"/);
  assert.match(html, /name="twitter:card"/);
  assert.doesNotMatch(html, /deck\.html/);
  assert.doesNotMatch(html, /github\.com/);
  assert.doesNotMatch(html, />\s*Home\s*</);
  assert.match(html, /help\/saving-sessions\.html/);

  const recordJs = await readRecord("web/record/record.js");
  assert.match(recordJs, /initSpectrum/);
  assert.match(recordJs, /BAND_COUNT\s*=\s*20/);
  assert.match(recordJs, /createInsightWorkspace/);
  assert.match(recordJs, /onSnapshot/);
  assert.match(recordJs, /mode:\s*"live"/);
  assert.match(recordJs, /saveSnapshotToAccount/);

  const recordHtml = html;
  assert.match(recordHtml, /btn-save-account/);
  assert.match(recordHtml, /app\/sessions\.html/);

  const workspace = await readRecord("web/live/insight-workspace.js");
  assert.match(workspace, /applySnapshot/);
  assert.match(workspace, /present-link/);
  assert.match(workspace, /formatSpeaker/);
  assert.match(workspace, /return "You"/);
  assert.match(workspace, /looksLikeTokenTitle/);
  assert.match(workspace, /skip-reason/);
  assert.match(workspace, /topic-slide/);
  assert.match(workspace, /upsertSlide/);
  assert.match(workspace, /insight-deck/);
});