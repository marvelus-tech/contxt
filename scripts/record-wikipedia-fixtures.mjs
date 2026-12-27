#!/usr/bin/env node
/** Record live Wikipedia HTTP responses used by citation claims. */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { citeWikipediaClaim } from "../dist/pipeline/wikipedia.js";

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
  "marie curie won two nobel prizes.",
  "the pacific ocean is the largest ocean on earth.",
  "photosynthesis converts light into chemical energy.",
  "shakespeare wrote hamlet.",
  "tokyo is the capital of japan.",
];

function normalizeUrl(url) {
  const parsed = new URL(url);
  const params = [...parsed.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
  return params.map(([k, v]) => `${k}=${v}`).join("&");
}

const responses = {};
const results = [];
const fetchImpl = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const response = await fetch(url, init);
  const body = await response.text();
  responses[normalizeUrl(url)] = { status: response.status, body };
  return new Response(body, { status: response.status, headers: response.headers });
};

for (const claim of claims) {
  const cited = await citeWikipediaClaim(claim, fetchImpl);
  results.push({
    claim,
    title: cited?.sourceTitle ?? null,
    text: cited?.text ?? null,
    url: cited?.sourceUrl ?? null,
  });
  await new Promise((r) => setTimeout(r, 350));
}

const outPath = resolve("test/fixtures/wikipedia-claims.json");
await mkdir(dirname(outPath), { recursive: true });
await writeFile(outPath, `${JSON.stringify({ results, responses }, null, 2)}\n`);
console.log(`wrote ${outPath} (${Object.keys(responses).length} responses)`);
for (const row of results) {
  console.log(`${row.title ?? "(none)"} | ${row.claim}`);
}
