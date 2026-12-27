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
  assert.match(html, /record-dock__viz/);
  assert.match(html, /record-dock__transport/);
  assert.match(html, /id="record-timer"/);
  assert.match(html, /id="btn-record-stop"/);
  assert.match(html, /id="btn-record-pause"/);
  assert.match(html, /session-research-info/);
  assert.match(html, /id="research-note"/);
  assert.match(html, /id="record-timer-phase"/);
  assert.match(html, /record-control-wrap__label/);
  assert.doesNotMatch(html, /record-dock__footer/);
  assert.match(html, /record-spectrum[\s\S]*record-dock__viz|record-dock__viz[\s\S]*id="record-spectrum"/);
  assert.match(html, /id="heard-now"/);

  const recordCss = await readRecord("web/record/record.css");
  assert.match(recordCss, /record-coach__inner[\s\S]*color-mix\(in srgb, var\(--paper\)/);
  assert.match(recordCss, /--record-instrument-bg:/);
  assert.match(recordCss, /--record-seg-dim:/);
  assert.match(recordCss, /\.record-dock__transport-cluster--live/);
  assert.match(recordCss, /\.record-transport-btn--pause/);
  assert.match(recordCss, /\.record-dock\.is-capturing \.record-dock__transport-cluster--live/);
  assert.doesNotMatch(recordCss, /\.research-pill::before/);
  assert.doesNotMatch(recordCss, /\.record-dock\.is-live \.record-dock__status\s*\{[^}]*font-size:\s*0/);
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
  assert.match(recordJs, /authenticatedFetch: createAuthenticatedFetch/);
  assert.match(recordJs, /initSpectrum/);
  assert.match(recordJs, /BAND_COUNT\s*=\s*20/);
  assert.doesNotMatch(recordJs, /record-spectrum__peak/);
  assert.match(recordJs, /is-peak/);
  assert.match(recordJs, /updatePauseTransport/);
  assert.match(recordJs, /Resuming/);
  assert.match(recordJs, /is-arming/);
  assert.match(recordJs, /createInsightWorkspace/);
  assert.match(recordJs, /appendTranscriptLine/);
  assert.match(recordJs, /onSnapshot/);
  assert.match(recordJs, /mode:\s*"live"/);
  assert.match(recordJs, /saveSnapshotToAccount/);

  const recordHtml = html;
  assert.match(recordHtml, /btn-save-account/);
  assert.doesNotMatch(recordHtml, /session-actions__legal/);
  assert.match(recordHtml, /class="mic-status"/);
  assert.doesNotMatch(recordHtml, /id="mic-status" class="sr-only"/);
  assert.match(recordHtml, /session-outcome-stats/);
  assert.match(recordHtml, /record-coach/);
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
  assert.match(workspace, /btnBrowse\.hidden = live/);
  assert.match(workspace, /patchPagePresentation/);
  assert.match(workspace, /topic-slide__frame--present/);

  assert.match(recordHtml, /data-presentation="v1"/);
  assert.match(recordCss, /\.topic-slide__hero-stat/);
  assert.match(recordJs, /topic-presentation\.js/);
  assert.match(recordJs, /schedulePresentationEnrichment/);
  assert.match(recordJs, /btn-record-stop/);
  assert.match(recordJs, /btn-record-pause/);
  assert.match(recordJs, /record-timer/);
  assert.match(recordJs, /is-capturing/);
  assert.match(recordJs, /is-paused/);
});