#!/usr/bin/env node
/**
 * CI gate for the 1992 demo fixture: offline cited facts (fixture + context packs).
 */
import { dirname, join, resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { createOfflineDemoResearcher } from "../dist/pipeline/context-research.js";
import { FixtureResearcher } from "../dist/pipeline/stages.js";
import { runReplay } from "../dist/harness/replay.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const fixtureResearcher = await FixtureResearcher.fromFile(
  join(root, "samples/research.json"),
);
const researcher = await createOfflineDemoResearcher({
  fixture: fixtureResearcher,
  contextPath: join(root, "samples/research-context.json"),
});

const result = await runReplay({
  inputPath: join(root, "samples/debate1992.json"),
  speed: 1000,
  researcher: "fixture",
  researchFixture: "samples/research.json",
  outRoot: join(root, "out"),
  stages: { researcher },
});

const { scorecard } = result;
if ((scorecard.pagesCreated ?? 0) !== 52) {
  throw new Error(
    `ci:debate expected the published 52 demo slides, got pagesCreated=${scorecard.pagesCreated}`,
  );
}
if ((scorecard.factsProposed ?? 0) < 1) {
  throw new Error(
    `ci:debate expected cited facts from offline demo researcher, got factsProposed=${scorecard.factsProposed}`,
  );
}

const deck = await readFile(result.deckPath, "utf8");
const factLists = [
  ...deck.matchAll(/<h2>Cited facts<\/h2>\s*<ul>(.*?)<\/ul>/gs),
];
const citedItems = factLists.flatMap((list) => [
  ...(list[1] ?? "").matchAll(/<li>/g),
]);
if (citedItems.length < 30) {
  throw new Error(
    `ci:debate deck must list cited facts with source links, found ${citedItems.length} <li> entries`,
  );
}

const truncatedHeadlines = [
  ...deck.matchAll(/<h1>[^<]*…<\/h1>/g),
];
if (truncatedHeadlines.length > 0) {
  throw new Error(
    `ci:debate deck must show full topic headlines (found ${truncatedHeadlines.length} truncated h1)`,
  );
}

console.log(
  `ci:debate ok pages=${scorecard.pagesCreated} factsProposed=${scorecard.factsProposed} deckFacts=${citedItems.length}`,
);
console.log(`output: ${result.runDir}`);