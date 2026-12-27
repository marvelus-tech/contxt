import assert from "node:assert/strict";
import test from "node:test";
import { pickRelevantHits } from "../pipeline/relevance.js";
import { WebResearcher } from "../pipeline/research.js";
import { normalizeClaim } from "../pipeline/stages.js";
import { createMicrophonePipeline } from "../web/mic/browser.js";
import type { Claim, Topic } from "../pipeline/types.js";

test("pickRelevantHits rejects Alma-Ata Protocol for Soviet Union dissolution claim", () => {
  const claim = "The Soviet Union dissolved in December 1991.";
  const hits = [
    {
      title: "Alma-Ata Protocol",
      url: "https://en.wikipedia.org/wiki/Alma-Ata_Protocol",
      content: "Signed in December 1991 as part of the dissolution of the Soviet Union.",
    },
    {
      title: "Dissolution of the Soviet Union",
      url: "https://en.wikipedia.org/wiki/Dissolution_of_the_Soviet_Union",
      content: "The Soviet Union was formally dissolved on 26 December 1991.",
    },
  ];
  const picked = pickRelevantHits(hits, claim);
  assert.equal(picked.length, 1);
  assert.match(picked[0]?.title ?? "", /Dissolution of the Soviet Union/i);
});

test("pickRelevantHits rejects vomiting incident for George Bush presidency claim", () => {
  const claim = "George Bush was the president of The United States in 1992.";
  const hits = [
    {
      title: "George H. W. Bush vomiting incident",
      url: "https://en.wikipedia.org/wiki/George_H._W._Bush_vomiting_incident",
      content: "On January 8, 1992, George H. W. Bush vomited at a state dinner in Japan.",
    },
    {
      title: "George H. W. Bush",
      url: "https://en.wikipedia.org/wiki/George_H._W._Bush",
      content: "George Herbert Walker Bush was the 41st president of the United States.",
    },
  ];
  const picked = pickRelevantHits(hits, claim);
  assert.equal(picked.length, 1);
  assert.match(picked[0]?.title ?? "", /^George H\. W\. Bush$/i);
});

test("pickRelevantHits rejects Reform Party vice presidential selection for Ross Perot claim", () => {
  const claim =
    "Ross Perot ran as an independent candidate in the 1992 presidential election.";
  const hits = [
    {
      title: "1996 Reform Party vice presidential candidate selection",
      url: "https://en.wikipedia.org/wiki/1996_Reform_Party_vice_presidential_candidate_selection",
      content: "Ross Perot founded the Reform Party after the 1992 election.",
    },
    {
      title: "Ross Perot 1992 presidential campaign",
      url: "https://en.wikipedia.org/wiki/Ross_Perot_1992_presidential_campaign",
      content: "Perot ran as an independent candidate in 1992.",
    },
  ];
  const picked = pickRelevantHits(hits, claim);
  assert.equal(picked.length, 1);
  assert.match(picked[0]?.title ?? "", /Ross Perot 1992/i);
});

test("pickRelevantHits matches Soviet Union dissolution against Wikipedia snippet", () => {
  const claim = "The Soviet Union dissolved in December 1991.";
  const hits = [
    {
      title: "Dissolution of the Soviet Union",
      url: "https://en.wikipedia.org/wiki/Dissolution_of_the_Soviet_Union",
      content: "The Soviet Union was formally dissolved on 26 December 1991.",
    },
    { title: "December", url: "https://en.wikipedia.org/wiki/December", content: "Twelfth month." },
  ];
  const picked = pickRelevantHits(hits, claim);
  assert.equal(picked.length, 1);
  assert.match(picked[0]?.title ?? "", /Soviet Union/i);
});

test("live pipeline accepts budget deficit claim when Wikipedia returns federal budget", async () => {
  const fetchImpl = async () =>
    new Response(
      JSON.stringify({
        query: {
          search: [
            {
              title: "United States federal budget",
              snippet:
                "The federal budget deficit in fiscal year 1992 was about $290 billion.",
            },
          ],
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  const { session } = createMicrophonePipeline(fetchImpl);
  await session.processSegments(
    [
      {
        startMs: 0,
        endMs: 4000,
        text: "In 1992 the federal budget deficit was over 300 billion dollars.",
      },
    ],
    4000,
  );
  const snapshot = session.snapshot();
  assert.ok(snapshot.pages.length >= 1, "expected a cited insight page");
  const facts = snapshot.pages.flatMap((p) => p.facts);
  assert.ok(facts.length >= 1);
  assert.match(facts[0]?.sourceUrl ?? "", /wikipedia\.org/i);
});

test("research tokens drop mega-digit expansions for billion-scale statistics", async () => {
  const claim: Claim = {
    id: "c-budget",
    text: "In 1992 the federal budget deficit was over 300 billion dollars.",
    normalized: normalizeClaim("In 1992 the federal budget deficit was over 300 billion dollars."),
    startMs: 0,
    endMs: 1000,
    checkable: true,
    type: "statistic",
  };
  const topic: Topic = {
    id: "topic-1",
    title: "Federal budget deficit 1992",
    tokens: [],
    claimIds: [],
  };
  let querySeen = "";
  const provider = {
    id: "wikipedia",
    fetchImpl: (async () =>
      new Response(JSON.stringify({ query: { pages: {} } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch,
    async search(query: string) {
      querySeen = query;
      return [
        {
          title: "United States federal budget",
          url: "https://en.wikipedia.org/wiki/United_States_federal_budget",
          content: "Deficit figures are reported by fiscal year.",
        },
      ];
    },
  };
  const researcher = new WebResearcher({ provider, maxFacts: 1 });
  const facts = await researcher.research(claim, topic);
  assert.ok(facts.length >= 1);
  assert.doesNotMatch(querySeen, /300000000000/);
  assert.match(querySeen.toLowerCase(), /billion|federal|budget/);
  assert.doesNotMatch(querySeen, /\b1992\b/);
});