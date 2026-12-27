#!/usr/bin/env node
import { WikipediaSearchProvider, enrichHitsWithExtracts, resolveWikipediaTitle, wikipediaHitFromTitle, fetchWikipediaLeadImage } from "../dist/pipeline/wikipedia.js";
import { buildIntentQuery, hitsToFacts, WebResearcher } from "../dist/pipeline/research.js";
import { normalizeClaim } from "../dist/pipeline/stages.js";

const claims = [
  "The federal budget deficit was over $300,000,000,000.",
  "The Soviet Union dissolved in December 1991.",
  "Ross Perot ran as an independent candidate in the nineteen ninety two presidential election.",
  "George Bush was the president of The United States in 1992.",
  "Marie Curie won two Nobel Prizes.",
  "The Eiffel Tower is in Paris.",
  "Coffee contains caffeine.",
  "Nelson Mandela became president of South Africa in 1994.",
  "Apple released the first iPhone in 2007.",
  "The Great Barrier Reef is in Australia.",
  "Insulin is used to treat diabetes.",
  "Barack Obama was president in 2012.",
  "Michael Jordan played in the NBA.",
  "Mercury is the closest planet to the Sun.",
  "John Adams was the second president of the United States.",
  "Mount Everest is the tallest mountain on Earth.",
  "Python is a popular programming language.",
  "The Amazon River flows through Brazil.",
  "Claude Monet painted impressionist landscapes.",
  "Florence is a city in Italy.",
  "James Brown was known as the Godfather of Soul.",
];

const topic = { id: "t", title: "", tokens: [], claimIds: [] };
const rows = [];
for (const text of claims) {
  const researcher = new WebResearcher({ provider: new WikipediaSearchProvider(), maxFacts: 1 });
  const claim = {
    id: "c",
    text,
    normalized: normalizeClaim(text),
    startMs: 0,
    endMs: 1000,
    checkable: true,
    type: "factual",
  };
  const facts = await researcher.research(claim, topic);
  const fact = facts[0];
  const img = fact?.sourceUrl ? await fetchWikipediaLeadImage(
    decodeURIComponent(new URL(fact.sourceUrl).pathname.replace(/^\/wiki\//, "").replace(/_/g, " ")),
    fetch,
  ) : null;
  rows.push({
    claim: text.slice(0, 72),
    article: fact?.sourceTitle ?? "(none)",
    fact: fact?.text?.slice(0, 140) ?? "(none)",
    image: img?.heroImageCredit ?? "(none)",
  });
  await new Promise((r) => setTimeout(r, 1600));
}

console.log("| Claim | Article | Fact (trimmed) | Image |");
console.log("| --- | --- | --- | --- |");
for (const row of rows) {
  const esc = (s) => String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");
  console.log(`| ${esc(row.claim)} | ${esc(row.article)} | ${esc(row.fact)} | ${esc(row.image)} |`);
}