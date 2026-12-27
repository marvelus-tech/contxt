import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  WebResearcher,
  TavilySearchProvider,
  buildResearchQuery,
  filterRelevantHits,
  hitsToFacts,
  scoreHitRelevance,
  type SearchHit,
} from "../pipeline/research.js";
import { createResearcher } from "../pipeline/researchers.js";
import { normalizeClaim } from "../pipeline/stages.js";
import type { Claim, Topic } from "../pipeline/types.js";

const solarClaim: Claim = {
  id: "claim-1",
  text: "Solar output supplied 40 percent of Spain's electricity at midday.",
  normalized: normalizeClaim(
    "Solar output supplied 40 percent of Spain's electricity at midday.",
  ),
  startMs: 200,
  endMs: 1200,
  checkable: true,
  type: "statistic",
};
const solarTopic: Topic = {
  id: "topic-1",
  title: "Solar Output",
  tokens: ["solar", "output"],
  claimIds: ["claim-1"],
};

test("buildResearchQuery drops wonder and keeps subject tokens for penguin curiosity", () => {
  const penguinClaim: Claim = {
    id: "claim-p",
    text: "Penguins are an interesting species and I wonder where they are located.",
    normalized: normalizeClaim(
      "Penguins are an interesting species and I wonder where they are located.",
    ),
    startMs: 0,
    endMs: 1000,
    checkable: true,
    type: "factual",
  };
  const topic: Topic = {
    id: "topic-p",
    title: "Penguins Species",
    tokens: ["penguins", "species"],
    claimIds: ["claim-p"],
  };
  const query = buildResearchQuery(penguinClaim, topic);
  assert.doesNotMatch(query.toLowerCase(), /wonder/);
  assert.match(query.toLowerCase(), /penguin/);
});

test("filterRelevantHits rejects Wonder homonym hits for penguin speech", () => {
  const claim =
    "Penguins are an interesting species and I wonder where they are located.";
  const hits: SearchHit[] = [
    { title: "Wonder Man", url: "https://en.wikipedia.org/wiki/Wonder_Man", content: "Marvel character" },
    { title: "Penguin", url: "https://en.wikipedia.org/wiki/Penguin", content: "Flightless birds" },
  ];
  const filtered = filterRelevantHits(hits, claim);
  assert.equal(filtered.length, 1);
  assert.match(filtered[0]?.title ?? "", /Penguin/i);
  assert.equal(scoreHitRelevance(hits[0]!, claim), 0);
});

test("buildResearchQuery keeps claim text and adds topic title when useful", () => {
  const query = buildResearchQuery(solarClaim, solarTopic);
  assert.match(query, /solar output/i);
  const harborTopic: Topic = {
    id: "topic-2",
    title: "Harbor Bond",
    tokens: ["harbor", "bond"],
    claimIds: [],
  };
  const harborClaim: Claim = {
    ...solarClaim,
    text: "The city council approved the harbor resilience bond.",
    normalized: normalizeClaim(
      "The city council approved the harbor resilience bond.",
    ),
  };
  assert.match(buildResearchQuery(harborClaim, harborTopic), /harbor bond/i);
});

test("hitsToFacts stores Wikipedia sourceTitle on facts", () => {
  const facts = hitsToFacts(
    [
      {
        title: "Dissolution of the Soviet Union",
        url: "https://en.wikipedia.org/wiki/Dissolution_of_the_Soviet_Union",
        content: "The Soviet Union was formally dissolved on 26 December 1991.",
      },
    ],
    1,
  );
  assert.equal(facts[0]?.sourceTitle, "Dissolution of the Soviet Union");
  assert.doesNotMatch(facts[0]?.text ?? "", /, of 1992/);
});

test("hitsToFacts deduplicates URLs and caps count", () => {
  const hits: SearchHit[] = [
    {
      url: "https://example.com/a",
      content: "First fact sentence with enough words to cite.",
      title: "A",
    },
    { url: "https://example.com/a", content: "Duplicate url should be skipped entirely." },
    {
      url: "https://example.com/b",
      content: "Second fact sentence with enough words to cite.",
    },
    {
      url: "https://example.com/c",
      content: "Third fact sentence with enough words to cite.",
    },
  ];
  const facts = hitsToFacts(hits, 2);
  assert.equal(facts.length, 2);
  assert.equal(facts[0]?.sourceUrl, "https://example.com/a");
  assert.equal(facts[1]?.sourceUrl, "https://example.com/b");
});

test("TavilySearchProvider maps JSON results", async () => {
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        results: [
          {
            title: "Solar in Spain",
            url: "https://www.ree.es/en",
            content: "Generation records are published daily.",
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  const provider = new TavilySearchProvider("test-key", mockFetch as typeof fetch);
  const hits = await provider.search("solar spain", 5);
  assert.equal(hits.length, 1);
  assert.equal(hits[0]?.url, "https://www.ree.es/en");
});

test("WebResearcher caches by normalized claim key", async () => {
  const dir = await mkdtemp(join(tmpdir(), "contxt-research-"));
  const cachePath = join(dir, "research-cache.json");
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return new Response(
      JSON.stringify({
        results: [
          {
            title: "Solar in Spain",
            url: "https://example.com/source",
            content: "Solar output supplied electricity in Spain at midday.",
          },
        ],
      }),
      { status: 200 },
    );
  };
  const stats = { requests: 0, cacheHits: 0 };
  const researcher = new WebResearcher({
    provider: new TavilySearchProvider("key", mockFetch as typeof fetch),
    cachePath,
    maxFacts: 3,
    stats,
  });
  const first = await researcher.research(solarClaim, solarTopic);
  const second = await researcher.research(solarClaim, solarTopic);
  assert.equal(first.length, 1);
  assert.equal(second.length, 1);
  assert.equal(calls, 1);
  assert.equal(stats.requests, 1);
  assert.equal(stats.cacheHits, 1);
  const disk = JSON.parse(await readFile(cachePath, "utf8")) as Record<string, unknown>;
  assert.ok(disk[solarClaim.normalized]);
  await rm(dir, { recursive: true, force: true });
});

test("createResearcher web mode skips when API key missing", async () => {
  const previous = process.env.TAVILY_API_KEY;
  delete process.env.TAVILY_API_KEY;
  try {
    const handle = await createResearcher({
      mode: "web",
      fixturePath: "samples/research.json",
    });
    const status = await handle.status();
    assert.equal(status.status, "skipped");
    assert.match(status.reason ?? "", /TAVILY_API_KEY/);
  } finally {
    if (previous) process.env.TAVILY_API_KEY = previous;
  }
});