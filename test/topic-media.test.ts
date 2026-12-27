import assert from "node:assert/strict";
import test from "node:test";
import { resolveTopicImage, wikipediaTitleFromSourceUrl } from "../pipeline/topic-media.js";

test("wikipediaTitleFromSourceUrl decodes wiki paths", () => {
  assert.equal(
    wikipediaTitleFromSourceUrl("https://en.wikipedia.org/wiki/Solar_power"),
    "Solar power",
  );
  assert.equal(wikipediaTitleFromSourceUrl("https://example.com/wiki/Foo"), null);
});

test("resolveTopicImage uses Wikipedia pageimages", async () => {
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = String(input);
    assert.match(url, /en\.wikipedia\.org/);
    return new Response(
      JSON.stringify({
        query: {
          pages: {
            "42": {
              title: "Solar power",
              thumbnail: { source: "https://upload.wikimedia.org/thumb/a.jpg", width: 640, height: 480 },
            },
          },
        },
      }),
    );
  };
  const result = await resolveTopicImage(
    "https://en.wikipedia.org/wiki/Solar_power",
    { fetchImpl },
  );
  assert.equal(result?.heroImageUrl, "https://upload.wikimedia.org/thumb/a.jpg");
  assert.equal(result?.thumbWidth, 640);
  assert.match(result?.heroImageCredit ?? "", /Wikipedia/);
});

test("resolveTopicImage returns null without a lead image on the cited article", async () => {
  let call = 0;
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = String(input);
    call += 1;
    assert.match(url, /en\.wikipedia\.org/);
    return new Response(JSON.stringify({ query: { pages: { "1": { title: "Penguins" } } } }));
  };
  const result = await resolveTopicImage("https://en.wikipedia.org/wiki/Penguins", {
    fetchImpl,
    topicTitle: "Emperor penguin",
  });
  assert.equal(call, 1);
  assert.equal(result, null);
});