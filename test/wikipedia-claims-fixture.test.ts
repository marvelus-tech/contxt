import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { citeWikipediaClaim } from "../pipeline/wikipedia.js";
import { isMeaningfulFactText } from "../pipeline/snippets.js";

type FixtureFile = {
  results: Array<{ claim: string; title: string | null; text: string | null; url: string | null }>;
  responses: Record<string, { status: number; body: string }>;
};

function normalizeUrl(url: string): string {
  const parsed = new URL(url);
  const params = [...parsed.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
  return params.map(([k, v]) => `${k}=${v}`).join("&");
}

test("recorded Wikipedia fixtures cite main or clearly related articles", async () => {
  const fixture = JSON.parse(
    await readFile(resolve("test/fixtures/wikipedia-claims.json"), "utf8"),
  ) as FixtureFile;
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const recorded = fixture.responses[normalizeUrl(url)];
    if (!recorded) {
      throw new Error(`missing fixture response for ${normalizeUrl(url)}`);
    }
    return new Response(recorded.body, {
      status: recorded.status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  assert.ok(fixture.results.length >= 26);
  for (const expected of fixture.results) {
    const cited = await citeWikipediaClaim(expected.claim, fetchImpl);
    assert.equal(cited?.sourceTitle, expected.title, expected.claim);
    assert.equal(cited?.text, expected.text, expected.claim);
    if (cited) {
      assert.ok(isMeaningfulFactText(cited.text, cited.sourceTitle), cited.text);
      assert.match(cited.text, /[.!?]["')\]]?$/u);
      assert.doesNotMatch(cited.text, /={2,}/);
    }
  }
});

test("Wikipedia 429 is retried and then surfaced as a rate-limit error", async () => {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return new Response("too many requests", {
      status: 429,
      headers: { "retry-after": "0.001" },
    });
  }) as typeof fetch;
  await assert.rejects(
    () => citeWikipediaClaim("Mount Everest is the tallest mountain on Earth.", fetchImpl),
    (error: unknown) =>
      error instanceof Error &&
      (error.name === "WikipediaRateLimitError" || /429/.test(error.message)),
  );
  assert.ok(calls >= 2, `expected bounded retries, got ${calls}`);
});
