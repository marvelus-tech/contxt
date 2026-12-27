import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanWikipediaSnippet,
  firstCompleteSentence,
  isMeaningfulFactText,
  isSnippetFragment,
  pickBestCitationSentence,
} from "../pipeline/snippets.js";
import { matchTokens } from "../pipeline/claims.js";
import { hitsToFacts } from "../pipeline/research.js";
import { pickRelevantHits } from "../pipeline/relevance.js";

test("matchTokens does not stem states into stat", () => {
  const tokens = matchTokens("George Bush was the president of The United States in 1992.");
  assert.ok(tokens.includes("state") || tokens.includes("states"));
  assert.equal(tokens.includes("stat"), false);
});

test("isMeaningfulFactText rejects title echoes and Systems.", () => {
  assert.equal(isMeaningfulFactText("Ross Perot", "Ross Perot"), false);
  assert.equal(isMeaningfulFactText("Systems.", "Ross Perot"), false);
  assert.ok(
    isMeaningfulFactText(
      "Henry Ross Perot ran an independent campaign in the 1992 U.S. presidential election.",
      "Ross Perot",
    ),
  );
});

test("cleanWikipediaSnippet keeps U.S. inside one sentence", () => {
  const snippet =
    "In fiscal year 1992 the U.S. federal budget recorded a deficit exceeding $290 billion in revenues of the U.S. Treasury.";
  const cleaned = cleanWikipediaSnippet(snippet);
  assert.match(cleaned, /U\.S\. federal budget/i);
  assert.doesNotMatch(cleaned, /revenues of the U\.$/);
  assert.equal(isSnippetFragment(cleaned), false);
});

test("cleanWikipediaSnippet rejects single-word fragments like Systems.", () => {
  assert.equal(isSnippetFragment("Systems."), true);
  const raw =
    "... Ross Perot founded an independent campaign. Systems. He ran in 1992.";
  const cleaned = cleanWikipediaSnippet(raw);
  assert.doesNotMatch(cleaned, /^Systems\./);
  assert.match(cleaned, /1992|independent|Perot/i);
});

test("hitsToFacts uses full sentences from Wikipedia ellipses", () => {
  const facts = hitsToFacts(
    [
      {
        title: "United States federal budget",
        url: "https://en.wikipedia.org/wiki/United_States_federal_budget",
        content:
          "... The federal budget deficit was about $290 billion in fiscal year 1992. Tax revenues of the U.S. government rose in the decade.",
      },
    ],
    1,
  );
  assert.ok(facts[0]?.text);
  assert.match(facts[0]!.text, /deficit.*1992/i);
  assert.doesNotMatch(facts[0]!.text, /revenues of the U\./);
});

test("firstCompleteSentence handles quoted speech inside snippet", () => {
  const text =
    'President Bush said "read my lips" during the 1992 campaign. He was the incumbent.';
  const first = firstCompleteSentence(text);
  assert.match(first, /1992 campaign/i);
});

test("pickBestCitationSentence skips pronoun-led Wikipedia fragments", () => {
  const raw =
    "... Ross Perot announced a campaign. He ran an independent campaign in 1992 as the nominee.";
  const picked = pickBestCitationSentence(raw, "Ross Perot");
  assert.match(picked, /Ross Perot announced/i);
  assert.doesNotMatch(picked, /^He ran/);
});

test("pickRelevantHits rejects Hong Kong Policy Act for George Bush presidency claim", () => {
  const claim =
    "George Bush was the president of The United States in 1992.";
  const hits = [
    {
      title: "Bush School of Government and Public Service",
      url: "https://en.wikipedia.org/wiki/Bush_School_of_Government_and_Public_Service",
      content: "Graduate school at Texas A&M named for George H. W. Bush.",
    },
    {
      title: "United States–Hong Kong Policy Act",
      url: "https://en.wikipedia.org/wiki/United_States%E2%80%93Hong_Kong_Policy_Act",
      content: "United States policy toward Hong Kong was updated in 1992.",
    },
    {
      title: "Presidency of George H. W. Bush",
      url: "https://en.wikipedia.org/wiki/Presidency_of_George_H._W._Bush",
      content: "George H. W. Bush served as president of the United States from 1989 to 1993.",
    },
    {
      title: "George H. W. Bush",
      url: "https://en.wikipedia.org/wiki/George_H._W._Bush",
      content: "George Herbert Walker Bush was the 41st president of the United States.",
    },
  ];
  const picked = pickRelevantHits(hits, claim);
  assert.ok(picked.length >= 1);
  assert.doesNotMatch(picked[0]?.title ?? "", /Hong Kong/i);
  assert.match(picked[0]?.title ?? "", /George|Bush|Presidency/i);
});