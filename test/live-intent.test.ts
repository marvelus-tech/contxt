import assert from "node:assert/strict";
import test from "node:test";
import { buildIntentQuery } from "../pipeline/research.js";
import { filterRelevantHits } from "../pipeline/relevance.js";
import { SessionDiscourseBuffer } from "../pipeline/discourse.js";
import { createMicrophonePipeline } from "../web/mic/browser.js";
import { normalizeClaim } from "../pipeline/stages.js";
import type { Claim, Topic } from "../pipeline/types.js";

function wikiFetchMock(
  rows: Array<{ title: string; snippet: string; extract?: string; disambiguation?: boolean }>,
): typeof fetch {
  return async (input: RequestInfo | URL) => {
    const href =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href);
    assert.match(href, /en\.wikipedia\.org/);
    if (url.searchParams.get("titles") && !url.searchParams.get("list")) {
      const titlesParam = url.searchParams.get("titles")!;
      const wanted = titlesParam.split("|").map((t) => t.trim().toLowerCase());
      const page =
        rows.find((row) => {
          const rt = row.title.toLowerCase();
          return wanted.some(
            (w) =>
              rt === w ||
              rt.startsWith(w) ||
              w.startsWith(rt) ||
              w.split(/\s+/).every((part) => part.length > 2 && rt.includes(part)),
          );
        }) ?? rows[0]!;
      return new Response(
        JSON.stringify({
          query: {
            pages: {
              "1": {
                title: page.title,
                extract: page.extract ?? page.snippet,
                ...(page.disambiguation ? { pageprops: { disambiguation: "" } } : {}),
              },
            },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.searchParams.get("list") === "search") {
      return new Response(
        JSON.stringify({
          query: { search: rows.map((row) => ({ title: row.title, snippet: row.snippet })) },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.searchParams.get("prop") === "links") {
      return new Response(
        JSON.stringify({
          query: {
            pages: {
              "1": {
                links: rows
                  .filter((row) => !row.disambiguation)
                  .slice(0, 3)
                  .map((row) => ({ title: row.title })),
              },
            },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    const titlesParam = url.searchParams.get("titles");
    if (titlesParam) {
      const wanted = titlesParam.split("|").map((t) => t.trim().toLowerCase());
      const page =
        rows.find((row) => {
          const rt = row.title.toLowerCase();
          return wanted.some(
            (w) =>
              rt === w ||
              rt.startsWith(w) ||
              w.startsWith(rt) ||
              w.split(/\s+/).every((part) => part.length > 2 && rt.includes(part)),
          );
        }) ?? {
          title: titlesParam.split("|")[0]!.replace(/_/g, " "),
          snippet: "",
          extract: "",
        };
      const pages: Record<
        string,
        { title: string; extract?: string; description?: string; pageprops?: { disambiguation: string } }
      > = {};
      for (const title of titlesParam.split("|")) {
        const key = String(Object.keys(pages).length + 1);
        pages[key] = {
          title: page.title,
          extract: page.extract ?? page.snippet,
          description: page.snippet,
          ...(page.disambiguation ? { pageprops: { disambiguation: "" } } : {}),
        };
      }
      return new Response(
        JSON.stringify({
          query: { pages },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ batchcomplete: "" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
}

test("buildIntentQuery prepends session anchor for penguin speech", () => {
  const buffer = new SessionDiscourseBuffer();
  buffer.push("Penguins are an interesting species.", 0);
  buffer.push("I wonder where they are located in the wild.", 3000);
  const discourse = buffer.snapshot(5200);
  const claim: Claim = {
    id: "c1",
    text: "Penguins are an interesting species and I wonder where they are located.",
    normalized: normalizeClaim(
      "Penguins are an interesting species and I wonder where they are located.",
    ),
    startMs: 0,
    endMs: 5200,
    checkable: true,
    type: "factual",
  };
  const topic: Topic = { id: "t1", title: "Penguins", tokens: ["penguins"], claimIds: ["c1"] };
  const query = buildIntentQuery(claim, topic, { discourse });
  assert.ok(query);
  assert.match(query!.toLowerCase(), /penguin/);
  assert.doesNotMatch(query!.toLowerCase(), /wonder/);
});

test("penguin live pipeline does not surface Wonder homonym Wikipedia hits", async () => {
  const fetchImpl = wikiFetchMock([
    { title: "Wonder Man", snippet: "A Marvel Comics character." },
    { title: "Wonder Years", snippet: "An American television show." },
    {
      title: "Penguin",
      snippet: "Spheniscidae are a family of flightless seabirds.",
      extract: "Penguins are a group of flightless seabirds.",
    },
  ]);
  const { session } = createMicrophonePipeline(fetchImpl);
  assert.equal(session.researchHandle.id, "hybrid-live");
  await session.processSegments(
    [
      { startMs: 0, endMs: 2400, text: "Penguins are an interesting species." },
    ],
    2400,
  );
  await session.processSegments(
    [
      { startMs: 2400, endMs: 5200, text: "I wonder where they are located in the wild." },
    ],
    5200,
  );
  const snapshot = session.snapshot();
  const wonderSlide = snapshot.pages.find((p) => /wonder/i.test(p.title));
  assert.equal(wonderSlide, undefined);
  const wonderFact = snapshot.pages.flatMap((p) => p.facts).find((f) => /wonder man/i.test(f.text));
  assert.equal(wonderFact, undefined);
});

test("filterRelevantHits rejects Wonder when discourse anchor is penguin", () => {
  const claim = "I wonder where they are located.";
  const discourse = {
    anchors: ["penguins", "penguin"],
    recentText: "Penguins are an interesting species.",
    dominantEntities: ["penguins"],
    primaryAnchor: "penguin",
  };
  const hits = filterRelevantHits(
    [
      { title: "Wonder Man", url: "https://en.wikipedia.org/wiki/Wonder_Man", content: "Marvel" },
      { title: "Penguin", url: "https://en.wikipedia.org/wiki/Penguin", content: "Birds" },
    ],
    claim,
    discourse,
  );
  assert.equal(hits.length, 1);
  assert.match(hits[0]?.title ?? "", /Penguin/i);
});

test("buildIntentQuery quotes Lake Ontario and drops tiny from search", () => {
  const claim: Claim = {
    id: "c-lake",
    text: "Lake Ontario is a tiny lake.",
    normalized: normalizeClaim("Lake Ontario is a tiny lake."),
    startMs: 0,
    endMs: 1000,
    checkable: true,
    type: "factual",
  };
  const topic: Topic = { id: "t-lake", title: "Lake Ontario", tokens: ["lake", "ontario"], claimIds: [] };
  const query = buildIntentQuery(claim, topic, {});
  assert.ok(query);
  assert.match(query!, /"Lake Ontario"/);
  assert.doesNotMatch(query!.toLowerCase(), /\btiny\b/);
});

test("black widow live pipeline avoids aircraft homonym", async () => {
  const fetchImpl = wikiFetchMock([
    { title: "Northrop P-61 Black Widow", snippet: "World War II night fighter." },
    { title: "Black Widow (Natasha Romanova)", snippet: "Marvel character." },
    {
      title: "Latrodectus",
      snippet: "Widow spiders including species found in the United States.",
      extract:
        "Latrodectus is a genus of widow spiders including species found in the United States.",
    },
    {
      title: "Black widow",
      snippet: "Widow spiders.",
      extract: "Widow spiders are venomous spiders of the genus Latrodectus.",
      disambiguation: true,
    },
  ]);
  const { session } = createMicrophonePipeline(fetchImpl);
  assert.equal(session.researchHandle.id, "hybrid-live");
  await session.processSegments(
    [
      {
        startMs: 0,
        endMs: 2000,
        text: "Are black widow spiders in the United States?",
      },
    ],
    2000,
  );
  const snapshot = session.snapshot();
  const facts = snapshot.pages.flatMap((p) => p.facts);
  assert.ok(facts.length >= 1);
  assert.doesNotMatch(facts[0]?.text ?? "", /P-61|Marvel/i);
  assert.ok(
    /latrodectus|spider|widow/i.test(
      `${facts[0]?.text ?? ""} ${facts[0]?.sourceUrl ?? ""}`,
    ),
  );
});