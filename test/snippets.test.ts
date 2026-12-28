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

test("pickBestCitationSentence keeps circa dates and rejects wiki headings", () => {
  const picked = pickBestCitationSentence(
    "William Shakespeare (c. 23 April 1564 – 23 April 1616) was an English playwright, poet and actor.",
    "Shakespeare",
  );
  assert.match(picked, /23 April 1564/);
  assert.equal(isSnippetFragment("== Career statistics == NBA champion."), true);
});

test("pickBestCitationSentence prefers claim detail over later subject-name repeats", () => {
  const curie =
    'Maria Salomea Skłodowska Curie (née Skłodowska; 7 November 1867 – 4 July 1934), better known as Marie Curie, was a Polish and naturalised-French physicist and chemist. She was the only person to win a Nobel Prize in two different scientific fields, sharing the 1903 Nobel Prize in Physics with her husband, Pierre Curie. Curie was the first woman to win a Nobel Prize, as well as the first person to win a Nobel Prize twice. In addition to her Nobel Prizes, she received numerous other honours and tributes; in 1995, she became the first woman to be entombed on her own merits in the Paris Panthéon, and Poland declared 2011 the Year of Marie Curie.';
  const curiePick = pickBestCitationSentence(curie, "Marie Curie", "Marie Curie won two Nobel Prizes.");
  assert.match(curiePick, /Nobel Prize/i);
  assert.doesNotMatch(curiePick, /Panthéon|Pantheon/i);

  const reef =
    "The Great Barrier Reef is the world's largest coral reef system. The reef is located in the Coral Sea, off the coast of Queensland, Australia. The Great Barrier Reef has long been known to and used by the Aboriginal Australian and Torres Strait Islander peoples.";
  const reefPick = pickBestCitationSentence(
    reef,
    "Great Barrier Reef",
    "The Great Barrier Reef is in Australia.",
  );
  assert.match(reefPick, /Australia/);
  assert.doesNotMatch(reefPick, /Aboriginal/i);

  const florence =
    "Florence (Italian: Firenze) is the capital and most populous city of the Italian region of Tuscany. From 1865 to 1871 the city served as the capital of the Kingdom of Italy.";
  const florencePick = pickBestCitationSentence(florence, "Florence", "Florence is a city in Italy.");
  assert.match(florencePick, /city of the Italian region/i);
});

test("citation text drops pronunciation guides and keeps life dates", () => {
  const eiffel = pickBestCitationSentence(
    "The Eiffel Tower ( EYE-fəl; French: Tour Eiffel [tuʁ ɛfɛl] ) is a lattice tower on the Champ de Mars in Paris, France.",
    "Eiffel Tower",
    "The Eiffel Tower is in Paris.",
  );
  assert.equal(
    eiffel,
    "The Eiffel Tower is a lattice tower on the Champ de Mars in Paris, France.",
  );
  const monet = pickBestCitationSentence(
    "Oscar-Claude Monet (UK: , US: ; French: [klod mɔnɛ]; 14 November 1840 – 5 December 1926) was a French painter and founder of Impressionism.",
    "Claude Monet",
  );
  assert.match(monet, /14 November 1840/);
  assert.doesNotMatch(monet, /klod|UK:|French:/);
  const florence = pickBestCitationSentence(
    "Florence (Italian: Firenze) is the capital and most populous city of the Italian region of Tuscany.",
    "Florence",
  );
  assert.match(florence, /Italian: Firenze/);
  const perot = pickBestCitationSentence(
    "Henry Ross Perot ( pə-ROH; June 27, 1930 – July 9, 2019) was an American businessman, politician, and philanthropist.",
    "Ross Perot",
  );
  assert.match(perot, /June 27, 1930/);
  assert.doesNotMatch(perot, /pə-ROH/);
});

test("pickBestCitationSentence prefers a self-contained sentence over He, She, or It", () => {
  const picked = pickBestCitationSentence(
    "Marie Curie won two Nobel Prizes, in Physics and in Chemistry. She was the only person to win a Nobel Prize in two different scientific fields.",
    "Marie Curie",
    "Marie Curie won two Nobel Prizes.",
  );
  assert.match(picked, /Marie Curie won two Nobel Prizes/);
  assert.doesNotMatch(picked, /^She /);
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