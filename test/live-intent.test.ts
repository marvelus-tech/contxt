import assert from "node:assert/strict";
import test from "node:test";
import { buildIntentQuery } from "../pipeline/research.js";
import { filterRelevantHits } from "../pipeline/relevance.js";
import { SessionDiscourseBuffer } from "../pipeline/discourse.js";
import { createMicrophonePipeline } from "../web/mic/browser.js";
import { normalizeClaim } from "../pipeline/stages.js";
import type { Claim, Topic } from "../pipeline/types.js";

test("buildIntentQuery prepends session anchor for penguin speech", () => {
  const buffer = new SessionDiscourseBuffer();
  buffer.push("Penguins are an interesting species.", 0);
  buffer.push("I wonder where they are located in the wild.", 3000);
  const discourse = buffer.snapshot(5200);
  const claim: Claim = {
    id: "c1",
    text: "Penguins are an interesting species and I wonder where they are located.",
    normalized: normalizeClaim(
      "Penguins are an interesting species and I wonder where they are located.",
    ),
    startMs: 0,
    endMs: 5200,
    checkable: true,
    type: "factual",
  };
  const topic: Topic = { id: "t1", title: "Penguins", tokens: ["penguins"], claimIds: ["c1"] };
  const query = buildIntentQuery(claim, topic, { discourse });
  assert.ok(query);
  assert.match(query!.toLowerCase(), /penguin/);
  assert.doesNotMatch(query!.toLowerCase(), /wonder/);
});

test("penguin live pipeline does not surface Wonder homonym Wikipedia hits", async () => {
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    assert.match(url, /en\.wikipedia\.org/);
    return new Response(JSON.stringify({
      query: {
        search: [
          { title: "Wonder Man", snippet: "A Marvel Comics character." },
          { title: "Wonder Years", snippet: "An American television show." },
          { title: "Penguin", snippet: "Spheniscidae are a family of flightless seabirds." },
        ],
      },
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const { session } = createMicrophonePipeline(fetchImpl);
  assert.ok(session.researchHandle.id.startsWith("web:"));
  await session.processSegments(
    [
      { startMs: 0, endMs: 2400, text: "Penguins are an interesting species." },
    ],
    2400,
  );
  await session.processSegments(
    [
      { startMs: 2400, endMs: 5200, text: "I wonder where they are located in the wild." },
    ],
    5200,
  );
  const snapshot = session.snapshot();
  const wonderSlide = snapshot.pages.find((p) => /wonder/i.test(p.title));
  assert.equal(wonderSlide, undefined);
  const wonderFact = snapshot.pages.flatMap((p) => p.facts).find((f) => /wonder man/i.test(f.text));
  assert.equal(wonderFact, undefined);
});

test("filterRelevantHits rejects Wonder when discourse anchor is penguin", () => {
  const claim = "I wonder where they are located.";
  const discourse = {
    anchors: ["penguins", "penguin"],
    recentText: "Penguins are an interesting species.",
    dominantEntities: ["penguins"],
    primaryAnchor: "penguin",
  };
  const hits = filterRelevantHits(
    [
      { title: "Wonder Man", url: "https://en.wikipedia.org/wiki/Wonder_Man", content: "Marvel" },
      { title: "Penguin", url: "https://en.wikipedia.org/wiki/Penguin", content: "Birds" },
    ],
    claim,
    discourse,
  );
  assert.equal(hits.length, 1);
  assert.match(hits[0]?.title ?? "", /Penguin/i);
});