import assert from "node:assert/strict";
import test from "node:test";
import {
  chooseSlideLayout,
  collectSlideImages,
  renderSlideFrameHtml,
  slidePartsForPage,
  slideTitleForPage,
} from "../web/live/slide-layouts.js";
import { extractDatapointsForPage, shouldSkipWikiFile } from "../web/live/topic-presentation.js";
import { shouldSkipWikiFile as skipFromLayouts } from "../web/live/slide-layouts.js";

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
    "mosaic",
  );
  assert.equal(
    chooseSlideLayout({
      id: "topic-1",
      facts: [{ text: "A cited fact." }],
      presentation: {
        images: [1, 2, 3, 4, 5, 6].map((n) => ({ url: `https://example.com/${n}.jpg` })),
      },
    }),
    "gallery",
  );
  assert.equal(
    chooseSlideLayout({
      id: "topic-mosaic",
      facts: [{ text: "A cited fact." }],
      presentation: {
        images: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ url: `https://example.com/${n}.jpg` })),
      },
    }),
    "mosaic",
  );
  assert.equal(
    chooseSlideLayout({
      id: "topic-gallery",
      facts: [{ text: "A cited fact." }],
      presentation: {
        datapoints: [{ value: "40", unit: "%", label: "of electricity" }],
        images: [1, 2, 3, 4, 5, 6].map((n) => ({ url: `https://example.com/${n}.jpg` })),
      },
    }),
    "mosaic",
  );
  assert.equal(
    chooseSlideLayout({
      facts: [{ text: "A cited fact." }],
      presentation: {
        datapoints: [{ value: "40", unit: "%", label: "of electricity" }],
        images: [{ url: "https://example.com/a.jpg" }, { url: "https://example.com/b.jpg" }],
      },
    }),
    "image-pair",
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
  const continued = slidePartsForPage({
    ...page,
    presentation: {
      images: [1, 2, 3].map((n) => ({ url: `https://example.com/${n}.jpg` })),
      datapoints: [{ value: "40", unit: "%" }],
    },
  });
  assert.equal(continued[1].page.presentation.images.length, 0);
  const continuedHtml = renderSlideFrameHtml(continued[1].page, { title: "Example" });
  assert.match(continuedHtml, /slide-layout--text/);
  assert.doesNotMatch(continuedHtml, /example.com\/1.jpg/);
});

test("slide titles skip boilerplate and knowledge sources stay unlabeled links", () => {
  assert.equal(
    slideTitleForPage({
      title: "Federal budget deficit",
      facts: [{
        text: "This claim was spoken in the opening of the 11 Oct 1992 presidential debate in St. Louis.",
        sourceTitle: "October 11, 1992 debate",
      }],
    }),
    "Federal budget deficit",
  );
  const html = renderSlideFrameHtml({
    facts: [{
      text: "A private note about the topic.",
      sourceUrl: "https://knowledge.cntxt.app/doc/1",
      sourceTitle: "Lab notes",
      provider: "knowledge",
    }],
  });
  assert.match(html, /Your knowledge/);
  assert.doesNotMatch(html, /href="https:\/\/knowledge\.cntxt\.app/);
  assert.equal(
    extractDatapointsForPage({
      facts: [{ text: "This claim was spoken in the opening of the 11 Oct 1992 presidential debate in St. Louis." }],
    }).length,
    0,
  );
  assert.equal(shouldSkipWikiFile("File:AP11 FINAL APPROACH.ogv"), true);
  assert.equal(shouldSkipWikiFile("File:En-us-Perot.oga"), true);
  assert.equal(skipFromLayouts("File:Flag_of_the_United_States.svg"), true);
  assert.equal(
    slideTitleForPage({
      title: "I think the principal issue that separates me is that",
      currentClaim:
        "I think the principal issue that separates me is that 5.5 million people came together on their own and put me on the ballot.",
    }),
    "5.5 million people came together",
  );
  const mosaic = renderSlideFrameHtml({
    id: "topic-mosaic-keys",
    title: "Eiffel Tower",
    facts: [{ text: "The tower opened in 1889.", sourceUrl: "https://en.wikipedia.org/wiki/Eiffel_Tower" }],
    presentation: {
      images: [1, 2, 3].map((n) => ({ url: `https://example.com/${n}.jpg`, alt: `Tower view ${n}` })),
    },
  });
  assert.match(mosaic, /slide-gallery__tile/);
  assert.match(mosaic, /role="dialog"/);
});
