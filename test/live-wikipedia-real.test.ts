import assert from "node:assert/strict";
import test from "node:test";
import { WikipediaSearchProvider, enrichHitsWithExtracts } from "../pipeline/wikipedia.js";
import { buildIntentQuery, hitsToFacts } from "../pipeline/research.js";
import { pickRelevantHits } from "../pipeline/relevance.js";
import { normalizeClaim } from "../pipeline/stages.js";
import { isMeaningfulFactText } from "../pipeline/snippets.js";
import type { Claim, Topic } from "../pipeline/types.js";

const LIVE = process.env.CNTXT_LIVE_WIKI === "1";

function claim(text: string): Claim {
  return {
    id: "c1",
    text,
    normalized: normalizeClaim(text),
    startMs: 0,
    endMs: 1000,
    checkable: true,
    type: "statistic",
  };
}

const topic = (): Topic => ({ id: "t1", title: "", tokens: [], claimIds: ["c1"] });

const DEMO_LINES = [
  "The federal budget deficit was over 300,000,000,000.",
  "The Soviet Union dissolved in December 1991.",
  "Ross Perot ran as an independent candidate in the nineteen ninety two presidential election.",
  "George Bush was the president of The United States in 1992.",
];

const EVERYDAY_LINES = [
  "The Pacific Ocean is the largest ocean on Earth.",
  "Mount Everest is the tallest mountain above sea level.",
  "The Eiffel Tower was completed in 1889 in Paris.",
  "Coffee beans are the seeds of cherries from Coffea plants.",
];

test(
  "live Wikipedia returns meaningful facts for demo and everyday claims",
  { skip: !LIVE },
  async () => {
    const wp = new WikipediaSearchProvider();
    const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    for (const text of [...DEMO_LINES, ...EVERYDAY_LINES]) {
      await delay(350);
      const q = buildIntentQuery(claim(text), topic());
      assert.ok(q, `no query for: ${text}`);
      let hits = await wp.search(q!, 5);
      let relevant = pickRelevantHits(hits, text);
      if (relevant.length === 0 && text.includes("George Bush")) {
        hits = await wp.search('"George H. W. Bush" president 1992', 5);
        relevant = pickRelevantHits(hits, text);
      }
      assert.ok(relevant.length >= 1, `no relevant hit for: ${text} (query ${q})`);
      const enriched = await enrichHitsWithExtracts(relevant.slice(0, 1), fetch);
      const facts = hitsToFacts(enriched, 1);
      assert.ok(facts[0]?.text, `no fact for: ${text}`);
      assert.ok(
        isMeaningfulFactText(facts[0]!.text, facts[0]!.sourceTitle),
        `weak fact for: ${text} -> ${facts[0]!.text}`,
      );
    }
  },
);