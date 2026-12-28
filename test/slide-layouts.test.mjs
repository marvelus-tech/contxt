import assert from "node:assert/strict";
import test from "node:test";
import {
  chooseSlideLayout,
  collectSlideImages,
  renderSlideFrameHtml,
  slidePartsForPage,
} from "../web/live/slide-layouts.js";

test("chooseSlideLayout picks text, image, mosaic, gallery, and data layouts", () => {
  assert.equal(chooseSlideLayout({ facts: [{ text: "A cited fact." }] }), "text");
  assert.equal(
    chooseSlideLayout({
      facts: [{ text: "A cited fact." }],
      presentation: { datapoints: [{ value: "40", unit: "%", label: "of electricity" }] },
    }),
    "data",
  );
  assert.equal(
    chooseSlideLayout({
      facts: [{ text: "A cited fact." }],
      presentation: { images: [{ url: "https://example.com/a.jpg", width: 400, height: 500 }] },
    }),
    "image-split",
  );
  assert.equal(
    chooseSlideLayout({
      facts: [{ text: "A cited fact." }],
      presentation: { images: [{ url: "https://example.com/wide.jpg", width: 1200, height: 500 }] },
    }),
    "image-wide",
  );
  assert.equal(
    chooseSlideLayout({
      facts: [{ text: "A cited fact." }],
      presentation: {
        images: [{ url: "https://example.com/a.jpg" }, { url: "https://example.com/b.jpg" }],
      },
    }),
    "image-pair",
  );
  assert.equal(
    chooseSlideLayout({
      facts: [{ text: "A cited fact." }],
      presentation: {
        images: [1, 2, 3, 4].map((n) => ({ url: `https://example.com/${n}.jpg` })),
      },
    }),
    "mosaic",
  );
  assert.equal(
    chooseSlideLayout({
      facts: [{ text: "A cited fact." }],
      presentation: {
        images: [1, 2, 3, 4, 5].map((n) => ({ url: `https://example.com/${n}.jpg` })),
      },
    }),
    "gallery",
  );
});

test("broken images are omitted and continuation slides split long topics", () => {
  const page = {
    id: "topic-1",
    facts: [1, 2, 3, 4].map((n) => ({
      text: `Fact ${n}`,
      sourceUrl: "https://en.wikipedia.org/wiki/Example",
    })),
    presentation: {
      images: [{ url: "https://example.com/ok.jpg" }, { url: "https://example.com/bad.jpg" }],
      brokenImages: ["https://example.com/bad.jpg"],
    },
  };
  assert.deepEqual(
    collectSlideImages(page).map((image) => image.url),
    ["https://example.com/ok.jpg"],
  );
  const parts = slidePartsForPage(page);
  assert.equal(parts.length, 2);
  assert.equal(parts[1].id, "topic-1::2");
  const html = renderSlideFrameHtml(page, { title: "Example", eyebrow: "You · 0:12" });
  assert.match(html, /slide-layout--image-split/);
  assert.match(html, /Wikipedia/);
  assert.doesNotMatch(html, /[—–]/);
});
