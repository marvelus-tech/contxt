import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { runReplay } from "../harness/replay.js";
import { createOfflineDemoResearcher } from "../pipeline/context-research.js";
import { FixtureResearcher } from "../pipeline/stages.js";
import { createMicrophonePipeline } from "../web/mic/browser.js";

const DEMO_TITLES = [
  "5.5 million people came together",
  "I was not put on the ballot by either of the two parties",
  "I was not put on the ballot by any PAC money, by any foreign lobbyist money, by any special interest money",
  "This is a movement that came from the people",
  "Constitution",
  "50 states all over this country",
  "Tonight I say to the president",
  "We saw that message in the late '70s, and we heard a lot about change",
  "The misery index went right through the roof",
  "Congress",
  "A lot of them are thrown out because of all the scandals",
  "I've worked hard to create good jobs and to educate people",
  "My state now ranks first in the country in job growth this year",
  "4th in income growth, 4th in the reduction of poverty",
  "We have gone from first to 13th in the world in wages in the last 12 years",
  "Since Mr. Bush and Mr. Reagan",
  "Personal income has dropped while people have worked harder",
  "In the last 4 years, there have been twice as many bankruptcies as new jobs created",
  "The same old experience is not relevant",
  "Cold War",
  "Controlling American",
  "Make everybody believe the economy",
  "But this country is not coming apart at the seams, for heaven's sakes",
  "We're the United States of America",
  "We, in spite of the economic problems, we are the most respected economy around the world",
  "We've been caught up in a global slowdown",
  "And yes, people are hurting",
  "I don't have any experience in running up a $4 trillion debt",
  "Gridlock government where nobody takes responsibility",
  "I've got a lot of experience not taking 10 years to solve a 10-minute problem",
  "Joe McCarthy",
  "I, then maybe they say, well, it was a youthful indiscretion",
  "I was 19 or 20 flying off an aircraft carrier",
  "They get on me, Bill's gotten on me about \"read my lips.\"",
  "But he has made, not admitted a mistake",
  "Demonstrate against his own country",
  "Some say, well, you're a little old-fashioned",
  "And they all say, well, it was a long time ago",
  "Say I made a terrible mistake",
  "The Commander-in-Chief",
  "Did they occur when you're a young person in your formative years",
  "Ross gave a good answer, but I've got to respond directly to Mr. Bush",
  "You have questioned my patriotism",
  "White House",
  "When over 50,000 other Americans did",
  "World War II",
  "Prescott Bush",
  "Governor Clinton",
  "Those are the people who in the 1980s had their incomes go up while their taxes went down",
  "So there would be no tax increases below $200,000",
  "We've got to have no more trickle-down",
  "We're down 35,000 jobs in the private sector",
];

test("1992 demo bake keeps the published 52 slides and drops filler titles", async () => {
  const directory = await mkdtemp(join(tmpdir(), "contxt-demo-slides-"));
  try {
    const fixtureResearcher = await FixtureResearcher.fromFile(resolve("samples/research.json"));
    const researcher = await createOfflineDemoResearcher({
      fixture: fixtureResearcher,
      contextPath: resolve("samples/research-context.json"),
    });
    const result = await runReplay({
      inputPath: resolve("samples/debate1992.json"),
      speed: 1000,
      researcher: "fixture",
      researchFixture: "samples/research.json",
      outRoot: directory,
      runId: "demo-slides",
      stages: { researcher },
    });
    assert.equal(result.pages.length, 52);
    assert.deepEqual(result.pages.map((page) => page.title), DEMO_TITLES);
    for (const title of ["Well", "Kids", "Maybe", "But I'd", "Mine"]) {
      assert.equal(result.pages.some((page) => page.title === title), false, title);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a renters follow-up cites knowledge and a filler opinion does not open a slide", async () => {
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/research")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { text?: string };
      if (/renters/i.test(body.text ?? "")) {
        return new Response(
          JSON.stringify({
            facts: [{
              text: "Renters insurance can cover sudden water damage to belongings.",
              sourceUrl: "https://www.libertymutual.com/property/renters-insurance",
              provider: "knowledge",
              private: true,
              citationLabel: "Your knowledge",
            }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ facts: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ query: { search: [] } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  const { session } = createMicrophonePipeline(fetchImpl, {
    researchApiBase: "https://knowledge.test",
    getKnowledgeBaseIds: () => ["knb_renters"],
  });
  await session.processSegments(
    [
      { startMs: 0, endMs: 1200, text: "Well, I think one thing that distinguishes is experience." },
      { startMs: 1200, endMs: 2400, text: "Does that apply to renters too?" },
    ],
    2400,
  );
  const snapshot = session.snapshot();
  assert.equal(snapshot.pages.some((page) => /^Well\b/i.test(page.title)), false);
  assert.ok(snapshot.pages.length >= 1, "expected a knowledge slide for the renters follow-up");
  const facts = snapshot.pages.flatMap((page) => page.facts);
  assert.ok(facts.some((fact) => /renters insurance/i.test(fact.text)));
});
