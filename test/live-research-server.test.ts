import assert from "node:assert/strict";
import test from "node:test";
import {
  LIVE_RESEARCH_COMPOSITE_BUDGET_MS,
  researchLiveClaim,
} from "../pipeline/api/live-research.js";

test("researchLiveClaim falls back to Wikipedia when composite providers are slow", async () => {
  const wikiTitle = "Dissolution of the Soviet Union";
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("tavily.com") || url.includes("googleapis.com")) {
      await new Promise((resolve) => {
        setTimeout(resolve, LIVE_RESEARCH_COMPOSITE_BUDGET_MS + 2_000);
      });
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("wikipedia.org")) {
      return new Response(
        JSON.stringify({
          query: {
            search: [
              {
                title: wikiTitle,
                snippet: "The Soviet Union was formally dissolved on 26 December 1991.",
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  };

  const started = Date.now();
  const facts = await researchLiveClaim(
    "The Soviet Union dissolved in December 1991.",
    "Soviet Union",
    { TAVILY_API_KEY: "tv-test", GOOGLE_FACT_CHECK_API_KEY: "gc-test" },
    fetchImpl,
  );
  const elapsed = Date.now() - started;

  assert.ok(
    elapsed < LIVE_RESEARCH_COMPOSITE_BUDGET_MS + 4_000,
    `expected Wikipedia fallback within budget window, took ${elapsed}ms`,
  );
  assert.ok(facts.length >= 1, "expected at least one Wikipedia fact");
  assert.match(facts[0]?.sourceUrl ?? "", /wikipedia\.org/i);
});

test("researchLiveClaim uses Wikipedia when composite providers error quickly", async () => {
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("tavily.com") || url.includes("googleapis.com")) {
      throw new Error("provider outage");
    }
    if (url.includes("wikipedia.org")) {
      const parsed = new URL(url);
      if (parsed.searchParams.get("prop")?.includes("extracts")) {
        return new Response(
          JSON.stringify({
            query: {
              pages: {
                "1": {
                  title: "Solar power",
                  extract: "Solar power converts sunlight into electricity using photovoltaic panels.",
                },
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          query: {
            search: [
              {
                title: "Solar power",
                snippet: "Solar power converts sunlight into electricity.",
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  };

  const facts = await researchLiveClaim(
    "Solar panels convert sunlight into electricity.",
    "Solar",
    { TAVILY_API_KEY: "tv-test" },
    fetchImpl,
  );
  assert.ok(facts.length >= 1);
});