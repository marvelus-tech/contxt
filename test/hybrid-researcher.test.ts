import assert from "node:assert/strict";
import test from "node:test";
import { HybridLiveResearcher } from "../pipeline/api/hybrid-researcher.js";
import type { Claim, Fact, Topic } from "../pipeline/types.js";
import { normalizeClaim } from "../pipeline/stages.js";

const claim: Claim = {
  id: "c-1",
  text: "The Soviet Union dissolved in December 1991.",
  normalized: normalizeClaim("The Soviet Union dissolved in December 1991."),
  startMs: 0,
  endMs: 1,
  checkable: true,
  type: "factual",
};

const topic: Topic = {
  id: "topic-1",
  title: "Soviet Union 1991",
  tokens: [],
  claimIds: [],
};

test("HybridLiveResearcher stops calling API after research 404", async () => {
  let apiCalls = 0;
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/research")) {
      apiCalls += 1;
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
  let wikiCalls = 0;
  const wikipedia: import("../pipeline/types.js").Researcher = {
    async research() {
      wikiCalls += 1;
      const facts: Fact[] = [
        {
          text: "Dissolved 26 December 1991.",
          sourceUrl: "https://en.wikipedia.org/wiki/Dissolution_of_the_Soviet_Union",
          sourceTitle: "Dissolution of the Soviet Union",
        },
      ];
      return facts;
    },
  };

  const hybrid = new HybridLiveResearcher(wikipedia, "https://api.example.com", fetchImpl);
  await hybrid.research(claim, topic);
  await hybrid.research(claim, topic);
  await hybrid.research(claim, topic);
  assert.equal(apiCalls, 1, "only one API attempt when endpoint is missing");
  assert.equal(wikiCalls, 3);
});