#!/usr/bin/env node
import {
  WikipediaSearchProvider,
  fetchWikipediaLeadImage,
  isWikipediaRateLimitError,
} from "../dist/pipeline/wikipedia.js";
import { WebResearcher } from "../dist/pipeline/research.js";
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

const extraClaims = [
  "marie curie won two nobel prizes.",
  "the pacific ocean is the largest ocean on earth.",
  "photosynthesis converts light into chemical energy.",
  "shakespeare wrote hamlet.",
  "tokyo is the capital of japan.",
];

const topic = { id: "t", title: "", tokens: [], claimIds: [] };
const rows = [];
const allClaims = [...claims, ...extraClaims];
for (const text of allClaims) {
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
  let fact;
  let status = "ok";
  try {
    const facts = await researcher.research(claim, topic);
    fact = facts[0];
    if (!fact) status = "no-result";
  } catch (error) {
    status = isWikipediaRateLimitError(error) ? "rate-limit" : "error";
  }
  let img = null;
  if (fact?.sourceUrl) {
    try {
      img = await fetchWikipediaLeadImage(
        decodeURIComponent(new URL(fact.sourceUrl).pathname.replace(/^\/wiki\//, "").replace(/_/g, " ")),
        fetch,
      );
    } catch (error) {
      if (isWikipediaRateLimitError(error)) status = "rate-limit";
    }
  }
  rows.push({
    claim: text.slice(0, 72),
    article: fact?.sourceTitle ?? (status === "rate-limit" ? "(rate-limit)" : "(none)"),
    fact: fact?.text?.slice(0, 140) ?? (status === "rate-limit" ? "(rate-limit)" : "(none)"),
    image: img?.heroImageCredit ?? "(none)",
    status,
    extra: extraClaims.includes(text),
  });
  await new Promise((r) => setTimeout(r, 400));
}

console.log("| Claim | Article | Fact (trimmed) | Image | Status |");
console.log("| --- | --- | --- | --- | --- |");
for (const row of rows) {
  const esc = (s) => String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");
  const label = row.extra ? `${row.claim} [extra]` : row.claim;
  console.log(`| ${esc(label)} | ${esc(row.article)} | ${esc(row.fact)} | ${esc(row.image)} | ${esc(row.status)} |`);
}
const core = rows.filter((row) => !row.extra);
const hits = core.filter((row) => row.status === "ok").length;
const limited = rows.filter((row) => row.status === "rate-limit").length;
console.log(`\nCore claims with facts: ${hits}/${core.length}; rate-limit rows: ${limited}`);