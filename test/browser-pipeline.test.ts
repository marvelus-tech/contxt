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