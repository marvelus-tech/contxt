import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { runReplay } from "../harness/replay.js";
import { ClaimIndex, classifyClaim, rewriteQuestionToClaim } from "../pipeline/claims.js";
import { extractEntityPhrases, grammaticalSubjectPhrase } from "../pipeline/entities.js";
import { HeuristicClaimExtractor } from "../pipeline/stages.js";
import { assemblyAiToSegments, deepgramToSegments } from "../pipeline/cloud.js";
import { digitizeNumbers, hasNumber } from "../pipeline/numbers.js";
import { applySpeakerNames, nameSpeakers } from "../pipeline/speakers.js";
import type { TranscriptSegment } from "../pipeline/types.js";

test("spelled-out and written numbers normalise to the same digits", () => {
  assert.equal(digitizeNumbers("a four trillion dollar debt"), "a 4000000000000 dollar debt");
  assert.equal(digitizeNumbers("a $4 trillion debt"), "a 4000000000000 dollars debt");
  assert.equal(digitizeNumbers("a $4,000,000,000,000 debt"), "a 4000000000000 dollars debt");
  assert.equal(digitizeNumbers("five and a half million people"), "5500000 people");
  assert.equal(digitizeNumbers("Russia in nineteen sixty nine"), "Russia in 1969");
  assert.equal(digitizeNumbers("from first to thirteenth"), "from 1st to 13th");
  assert.equal(digitizeNumbers("the late seventies"), "the late 70s");
  assert.equal(digitizeNumbers("a hundred and fifty billion dollars"), "150000000000 dollars");
});

test("lone 'one' and 'first' are not figures", () => {
  assert.equal(hasNumber("That is one of the best things."), false);
  assert.equal(hasNumber("The first thing I would do."), false);
  assert.equal(hasNumber("We are down thirty five thousand jobs."), true);
});

test("classifier drops greetings, procedure, questions and filler", () => {
  assert.equal(classifyClaim("Good evening, Jim.").reason, "greeting");
  assert.equal(classifyClaim("Governor Clinton, a one minute response.").reason, "procedural");
  assert.equal(classifyClaim("President Bush, 1 minute to respond.").reason, "procedural");
  assert.equal(classifyClaim("The first question goes to Mr. Perot.").reason, "procedural");
  assert.equal(classifyClaim("So there will be no tax increases below 200,000?").reason, "question");
  const wonder = classifyClaim("I wonder where they are located in the wild.");
  assert.equal(wonder.checkable, false);
  assert.equal(wonder.keep, true);
  const penguinFactual = classifyClaim(
    "Penguins are an interesting species that live in cold regions.",
  );
  assert.equal(penguinFactual.checkable, true);
  assert.equal(classifyClaim("I'll talk about that a little bit later.").reason, "filler");
});

test("classifier tags claim types and only statistic and factual are checkable", () => {
  const cases: Array<[string, string, boolean]> = [
    ["I don't have any experience in running up a four trillion dollar debt.", "statistic", true],
    ["We're down 35,000 jobs in the private sector.", "statistic", true],
    ["Your father was right to stand up to Joe McCarthy.", "factual", true],
    ["I want to give people permanent incentives on investment.", "promise", false],
    ["Many people will trade for it.", "prediction", false],
    ["I think character is a very important question.", "opinion", false],
  ];
  for (const [text, type, checkable] of cases) {
    const verdict = classifyClaim(text);
    assert.equal(verdict.type, type, text);
    assert.equal(verdict.checkable, checkable, text);
  }
});

test("repeated claims merge across the recording and keep every occurrence", () => {
  const index = new ClaimIndex();
  index.add({ claimId: "c1", startMs: 1000, endMs: 2000, speaker: "Ross Perot", text: "We have a $4 trillion debt." });
  index.add({ claimId: "c2", startMs: 5000, endMs: 6000, speaker: "Bill Clinton", text: "Unemployment rose in 1991." });
  const repeat = index.add({
    claimId: "c3",
    startMs: 900000,
    endMs: 901000,
    speaker: "Ross Perot",
    text: "We have a four trillion dollar debt.",
  });
  assert.equal(repeat.isRepeat, true);
  assert.equal(index.merged.length, 2);
  assert.deepEqual(repeat.merged.occurrences.map((o) => o.startMs), [1000, 900000]);
  // Same figure alone is not enough.
  const different = index.add({ claimId: "c4", startMs: 1, endMs: 2, text: "For 4 years nothing happened in Washington at all." });
  assert.equal(different.isRepeat, false);
});

test("speaker naming uses introductions and address cues", () => {
  const segments: TranscriptSegment[] = [
    { startMs: 0, endMs: 1, speaker: "Speaker A", text: "Good evening. I am Jane Moderator of Channel Nine, and I will be the moderator tonight. The first question goes to Senator Smith. Senator Smith, what is your plan?" },
    { startMs: 1, endMs: 2, speaker: "Speaker B", text: "Thank you, Jane. My plan cuts the deficit in half by 1996." },
    { startMs: 2, endMs: 3, speaker: "Speaker A", text: "Governor Jones, one minute." },
    { startMs: 3, endMs: 4, speaker: "Speaker C", text: "Senator Smith has voted for 12 tax increases." },
    { startMs: 4, endMs: 5, speaker: "Speaker D", text: "Hmm." },
  ];
  const result = nameSpeakers(segments);
  const names = Object.fromEntries(result.speakers.map((s) => [s.label, s.name]));
  assert.equal(names["Speaker A"], "Jane Moderator");
  assert.equal(names["Speaker B"], "Smith");
  assert.equal(names["Speaker C"], "Jones");
  assert.equal(names["Speaker D"], "Speaker D");
  assert.equal(result.byLabel.get("Speaker A")?.role, "moderator");
  assert.equal(result.byLabel.get("Speaker D")?.named, false);
  const hinted = nameSpeakers(segments, { hints: ["Jane Moderator", "Pat Smith", "Lee Jones"] });
  assert.equal(hinted.byLabel.get("Speaker B")?.name, "Pat Smith");
  const applied = applySpeakerNames(segments, result);
  assert.equal(applied[0]?.speaker, "Jane Moderator");
  assert.equal(typeof applied[0]?.speakerConfidence, "number");
});

test("speaker naming on real AssemblyAI and Deepgram output, no names given", async () => {
  const expected = ["lehrer", "perot", "clinton", "bush", "compton"];
  for (const file of ["assemblyai_u3pro", "deepgram_nova3_keyterms_opus"]) {
    const raw = JSON.parse(await readFile(resolve(`bakeoff/raw/${file}.json`), "utf8"));
    const segments = raw.results ? deepgramToSegments(raw) : assemblyAiToSegments(raw);
    const result = nameSpeakers(segments);
    const surnames = result.speakers.filter((s) => s.named).map((s) => s.name.split(" ").at(-1)!.toLowerCase());
    assert.deepEqual([...surnames].sort(), [...expected].sort(), file);
  }
});

test("rewriteQuestionToClaim turns checkable questions into declaratives", () => {
  const driving = rewriteQuestionToClaim("Can safe driving bring the car policy price down?");
  assert.equal(driving && "text" in driving ? driving.text : "", "safe driving can bring the car policy price down.");
  const spiders = rewriteQuestionToClaim("Are black widow spiders in the United States?");
  assert.ok(spiders && !("unresolved" in spiders));
  assert.match((spiders as { text: string }).text, /black widow spiders are in/i);
  const poison = rewriteQuestionToClaim("Are they poisonous?", "Black widow spiders");
  assert.ok(poison && !("unresolved" in poison));
  assert.match((poison as { text: string }).text, /black widow spiders are poisonous/i);
  const unresolved = rewriteQuestionToClaim("Are they poisonous?");
  assert.ok(unresolved && "unresolved" in unresolved);
});

test("extractEntityPhrases prefers Lake Ontario over loose tokens", () => {
  const phrases = extractEntityPhrases("Lake Ontario is a tiny lake near Toronto.");
  assert.ok(phrases.some((p) => /lake ontario/i.test(p)));
});

test("extractEntityPhrases keeps numbered names such as Apollo 11", () => {
  const phrases = extractEntityPhrases("I wonder if Apollo 11 landed on the Moon.");
  assert.ok(phrases.some((p) => /^apollo 11$/i.test(p)));
  const spoken = extractEntityPhrases("Apollo eleven landed on the Moon in 1969.");
  assert.ok(spoken.some((p) => /^apollo 11$/i.test(p)));
});

test("grammaticalSubjectPhrase reads lowercase and common-noun subjects", () => {
  assert.equal(grammaticalSubjectPhrase("marie curie won two nobel prizes."), "marie curie");
  assert.equal(
    grammaticalSubjectPhrase("The federal budget deficit was over $300,000,000,000."),
    "federal budget deficit",
  );
  assert.equal(
    grammaticalSubjectPhrase("In '2, the federal budget deficit was over $300,000,000,000."),
    "federal budget deficit",
  );
  assert.equal(
    grammaticalSubjectPhrase("In 1992 the federal budget deficit was over $300,000,000,000."),
    "federal budget deficit",
  );
  assert.equal(grammaticalSubjectPhrase("coffee contains caffeine."), "coffee");
  assert.equal(grammaticalSubjectPhrase("Insulin is used to treat diabetes."), "Insulin");
  assert.equal(
    grammaticalSubjectPhrase(
      "which is taking place before an audience here in the athletic complex on the campus of Washington University in St. Louis, Missouri.",
    ),
    "Washington University",
  );
});

test("extractor splits a merged sentence when speech recognition drops the break", async () => {
  const extractor = new HeuristicClaimExtractor();
  const claims = await extractor.extract(
    [
      {
        startMs: 0,
        endMs: 4000,
        text: "In '2, the federal budget deficit was over $300,000,000,000 The Soviet Union dissolved in December 1991.",
      },
    ],
    { mediaTimeMs: 4000 },
  );
  assert.equal(claims.length, 2);
  assert.match(claims[0]?.text ?? "", /budget deficit/i);
  assert.doesNotMatch(claims[0]?.text ?? "", /Soviet Union/i);
  assert.match(claims[1]?.text ?? "", /Soviet Union/i);
});

test("extractor joins a claim split after Mr.", async () => {
  const extractor = new HeuristicClaimExtractor();
  const claims = await extractor.extract(
    [
      { startMs: 0, endMs: 1000, speaker: "CLINTON", text: "Since Mr. Bush and Mr." },
      { startMs: 1000, endMs: 1800, speaker: "CLINTON", text: "Reagan have been in." },
    ],
    { mediaTimeMs: 1800 },
  );
  assert.equal(claims.length, 1);
  assert.equal(claims[0]?.text, "Since Mr. Bush and Mr. Reagan have been in.");
});

test("extractor marks derivedFromQuestion and resolves they", async () => {
  const extractor = new HeuristicClaimExtractor();
  const first = await extractor.extract(
    [{ startMs: 0, endMs: 1000, text: "Are black widow spiders in the United States?" }],
    { mediaTimeMs: 1000 },
  );
  assert.equal(first.length, 1);
  assert.equal(first[0]?.derivedFromQuestion, true);
  const second = await extractor.extract(
    [{ startMs: 1000, endMs: 2000, text: "Are they poisonous?" }],
    { mediaTimeMs: 2000 },
  );
  assert.equal(second.length, 1);
  assert.match(second[0]?.text ?? "", /poisonous/i);
});

test("short follow-up questions stay available and filler questions are dropped", async () => {
  const extractor = new HeuristicClaimExtractor();
  const follow = await extractor.extract(
    [{ startMs: 0, endMs: 1000, text: "Does that apply to renters too?" }],
    { mediaTimeMs: 1000 },
  );
  assert.equal(follow.length, 1);
  assert.equal(follow[0]?.derivedFromQuestion, true);
  assert.equal(follow[0]?.checkable, false);
  assert.match(follow[0]?.text ?? "", /renters/i);

  for (const text of ["And what happened?", "Well?", "Maybe?", "Kids?"]) {
    const dropped = await extractor.extract(
      [{ startMs: 0, endMs: 1000, text }],
      { mediaTimeMs: 1000 },
    );
    assert.equal(dropped.length, 0, text);
  }
});

test("replay sends only checkable claims to pages and lists all claims with types", async () => {
  const directory = await mkdtemp(join(tmpdir(), "contxt-claims-"));
  try {
    const fixture = join(directory, "talk.json");
    await writeFile(
      fixture,
      JSON.stringify({
        segments: [
          { startMs: 0, endMs: 1000, speaker: "Speaker A", text: "Good evening and welcome." },
          { startMs: 1000, endMs: 2000, speaker: "Speaker B", text: "Our debt reached four trillion dollars this year." },
          { startMs: 2000, endMs: 3000, speaker: "Speaker B", text: "I think that is a disgrace for this country." },
          { startMs: 3000, endMs: 4000, speaker: "Speaker C", text: "The debt reached $4 trillion this year, yes." },
        ],
      }),
    );
    const result = await runReplay({
      inputPath: fixture,
      researchFixture: resolve("samples/research.json"),
      speed: 100_000,
      outRoot: directory,
      runId: "claims",
    });
    const claims = JSON.parse(await readFile(result.claimsPath, "utf8")) as Array<{
      type: string;
      checkable: boolean;
      occurrences: unknown[];
    }>;
    assert.deepEqual(claims.map((c) => [c.type, c.checkable, c.occurrences.length]), [
      ["statistic", true, 2],
      ["opinion", false, 1],
    ]);
    assert.equal(result.pages.length, 1);
    assert.equal(result.scorecard.claimStats?.dropped?.greeting, 1);
    assert.equal(result.scorecard.claimStats?.checkableUnique, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
