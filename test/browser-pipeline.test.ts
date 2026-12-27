import assert from "node:assert/strict";
import test from "node:test";
import { HtmlPageBuilder } from "../pipeline/stages.js";
import { createMicrophonePipeline } from "../web/mic/browser.js";

test("createMicrophonePipeline uses hybrid live research handle id", () => {
  const { session } = createMicrophonePipeline(async () => new Response("{}", { status: 500 }));
  assert.equal(session.researchHandle.id, "hybrid-live");
});

test("multiple sentences in one final batch each get Wikipedia research", async () => {
  let wikiCalls = 0;
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = input instanceof URL ? input.href : typeof input === "string" ? input : input.url;
    if (url.includes("wikipedia.org")) {
      wikiCalls += 1;
      const query = new URL(url).searchParams.get("srsearch")?.toLowerCase() ?? "";
      const hit =
        query.includes("soviet")
          ? {
              title: "Dissolution of the Soviet Union",
              snippet: "The Soviet Union was formally dissolved in December 1991.",
            }
          : {
              title: "United States federal budget",
              snippet: "The federal budget deficit was large in fiscal year 1992.",
            };
      return new Response(
        JSON.stringify({ query: { search: [hit] } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("{}", { status: 404 });
  };
  const text =
    "The federal budget deficit was large in 1992. The Soviet Union dissolved in December 1991.";
  const { session } = createMicrophonePipeline(fetchImpl);
  await session.processSegments([{ startMs: 0, endMs: 10_000, text }], 10_000);
  const snapshot = session.snapshot();
  assert.ok(wikiCalls >= 2, `expected wikipedia calls, got ${wikiCalls}`);
  assert.ok(snapshot.pages.length >= 2, `expected 2 pages, got ${snapshot.pages.length}`);
});

test("demo speech returns full fact sentences and Bush presidency source", async () => {
  const extractForTitle = (title: string) => {
    const t = title.toLowerCase();
    if (t.includes("ross perot"))
      return "Henry Ross Perot was an American businessman and politician who ran an independent campaign in the 1992 U.S. presidential election.";
    if (t.includes("george h. w. bush") || t.includes("presidency of george"))
      return "George Herbert Walker Bush was the 41st president of the United States from 1989 to 1993.";
    return "";
  };
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = input instanceof URL ? input.href : typeof input === "string" ? input : input.url;
    if (!url.includes("wikipedia.org")) return new Response("{}", { status: 404 });
    const parsed = new URL(url);
    if (parsed.searchParams.get("titles") && !parsed.searchParams.get("list")) {
      const titles = parsed.searchParams.get("titles") ?? "";
      const title = titles.split("|")[0]!.replace(/_/g, " ");
      const extract = extractForTitle(title) || "Reference article.";
      return new Response(
        JSON.stringify({
          query: {
            pages: { "1": { title, extract } },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (parsed.searchParams.get("prop")?.includes("extracts")) {
      const titles = parsed.searchParams.get("titles") ?? "";
      const pages: Record<string, { title: string; extract: string }> = {};
      for (const title of titles.split("|")) {
        const extract = extractForTitle(title);
        if (extract) pages["1"] = { title, extract };
      }
      return new Response(JSON.stringify({ query: { pages } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    const query = parsed.searchParams.get("srsearch")?.toLowerCase() ?? "";
    let hit;
    if (query.includes("soviet") || query.includes("dissolution")) {
      hit = {
        title: "Dissolution of the Soviet Union",
        snippet:
          "... The Soviet Union was formally dissolved on 26 December 1991 after republics declared independence.",
      };
    } else if (query.includes("perot")) {
      hit = {
        title: "Ross Perot",
        snippet: "... Systems. He ran an independent campaign in the 1992 U.S. presidential election… as the nominee",
      };
    } else if (query.includes("bush") || query.includes("george")) {
      hit = {
        title: "Presidency of George H. W. Bush",
        snippet:
          "George H. W. Bush served as the 41st president of the United States from 1989 to 1993.",
      };
    } else {
      hit = {
        title: "United States federal budget",
        snippet:
          "... In fiscal year 1992 the U.S. federal budget deficit was about $290 billion in revenues of the U.S. Treasury.",
      };
    }
    return new Response(
      JSON.stringify({ query: { search: [hit] } }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  const text =
    "The federal budget deficit was over 300,000,000,000. The Soviet Union dissolved in December 1991. Ross Perot ran as an independent candidate in the nineteen ninety two presidential election. George Bush was the president of The United States in 1992.";
  const { session } = createMicrophonePipeline(fetchImpl);
  await session.processSegments([{ startMs: 0, endMs: 40_000, text }], 40_000);
  const snapshot = session.snapshot();
  const facts = snapshot.pages.flatMap((p) => p.facts);
  assert.ok(facts.length >= 4, `expected 4 cited facts, got ${facts.length}`);
  for (const fact of facts) {
    assert.ok(fact.text.length >= 20, `fact too short: ${fact.text}`);
    assert.doesNotMatch(fact.text, /revenues of the U\.$/);
    assert.doesNotMatch(fact.text, /^Systems\.$/);
    assert.doesNotMatch(fact.text, /^Fight\.$/);
  }
  const bushFact = facts.find((f) => /george|bush|president/i.test(f.sourceTitle ?? f.text));
  assert.ok(bushFact, "expected Bush-related fact");
  assert.doesNotMatch(bushFact?.sourceTitle ?? bushFact?.text ?? "", /Hong Kong/i);
});

test("irrelevant Wikipedia hits do not create empty pages in browser pipeline", async () => {
  let buildCalls = 0;
  const originalBuild = HtmlPageBuilder.prototype.build;
  HtmlPageBuilder.prototype.build = function patchedBuild(...args) {
    buildCalls += 1;
    return originalBuild.apply(this, args);
  };
  try {
    const fetchImpl = async () =>
      new Response(
        JSON.stringify({
          query: {
            search: [
              { title: "Wonder Man", snippet: "A Marvel Comics character." },
              { title: "Wonder Years", snippet: "An American television show." },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    const { session } = createMicrophonePipeline(fetchImpl);
    await session.processSegments(
      [
        { startMs: 0, endMs: 2400, text: "Penguins are an interesting species." },
        {
          startMs: 2400,
          endMs: 5200,
          text: "I wonder where they are located in the wild.",
        },
      ],
      5200,
    );
    const snapshot = session.snapshot();
    assert.equal(snapshot.pages.length, 0);
    assert.equal(buildCalls, 0);
    const miss = snapshot.timeline.find((e) => e.type === "research-no-relevant-hit");
    assert.ok(miss, "expected research-no-relevant-hit timeline event");
  } finally {
    HtmlPageBuilder.prototype.build = originalBuild;
  }
});