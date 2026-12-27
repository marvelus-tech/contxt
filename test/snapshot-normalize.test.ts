import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";

test("normalizeSavedSnapshot builds transcript pages when pages array is empty", async () => {
  const { normalizeSavedSnapshot } = await import(
    resolve("web/app/snapshot-normalize.js")
  );
  const normalized = normalizeSavedSnapshot({
    pages: [],
    transcript: ["First line of the session.", "Second line here."],
    timeline: [],
  });
  assert.equal(normalized.transcriptOnly, true);
  assert.equal(normalized.pages.length, 2);
  assert.equal(normalized.pages[0]?.id, "transcript-1");
  assert.equal(normalized.pages[0]?.currentClaim, "First line of the session.");
  assert.deepEqual(normalized.pages[0]?.facts, []);
});

test("normalizeSavedSnapshot leaves cited pages untouched", async () => {
  const { normalizeSavedSnapshot } = await import(
    resolve("web/app/snapshot-normalize.js")
  );
  const pages = [
    {
      id: "topic-1",
      title: "Budget",
      currentClaim: "Deficit claim",
      facts: [{ text: "FY1992 deficit", sourceUrl: "https://example.com" }],
    },
  ];
  const normalized = normalizeSavedSnapshot({ pages, timeline: [] });
  assert.equal(normalized.transcriptOnly, false);
  assert.equal(normalized.pages.length, 1);
  assert.equal(normalized.pages[0]?.id, "topic-1");
});