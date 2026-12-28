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
  const eight = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ url: `https://example.com/${n}.jpg` }));
  const layouts = new Set(
    ["topic-a", "topic-b", "topic-c", "topic-d", "topic-e", "topic-f", "topic-g", "topic-h"].map((id) =>
      chooseSlideLayout({
        id,
        facts: [{ text: "A cited fact." }],
        presentation: { images: eight },
      }),
    ),
  );
  assert.equal(layouts.has("image-split") || layouts.has("image-wide"), true);
  assert.equal(layouts.has("image-pair"), true);
  assert.equal(layouts.has("mosaic") || layouts.has("gallery"), true);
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
      citationLabel: "notes.pdf, page 1",
      provider: "knowledge",
      private: true,
    }],
  });
  assert.match(html, /Your knowledge/);
  assert.doesNotMatch(html, /notes\.pdf, page 1/);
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
  assert.equal(shouldSkipWikiFile("File:Egypt_location_map.png"), true);
  assert.equal(shouldSkipWikiFile("File:Africa_map.jpg"), true);
  assert.deepEqual(
    collectSlideImages({
      presentation: {
        images: [
          { url: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Bush.jpg/320px-Bush.jpg", alt: "Bush" },
          { url: "https://upload.wikimedia.org/wikipedia/commons/a/a1/Bush.jpg", alt: "Bush portrait" },
          { url: "https://upload.wikimedia.org/wikipedia/commons/e/e1/Egypt_location_map.png", alt: "Egypt location map" },
        ],
      },
    }).map((image) => image.alt),
    ["Bush"],
  );
  assert.equal(
    extractDatapointsForPage({
      title: "I don't have any experience in running up a $4 trillion debt",
      facts: [{ text: "Gross federal debt was about $4 trillion during 1992." }],
    })[0]?.value,
    "$4 trillion",
  );
  assert.equal(
    slideTitleForPage({
      title: "Ross",
      currentClaim: "Ross gave a good answer, but I've got to respond directly to Mr.",
    }),
    "Ross gave a good answer, but I've got to respond directly",
  );
  assert.equal(
    slideTitleForPage({
      title: "have gone from first to 13th",
      currentClaim: "We have gone from first to 13th in the world in wages in the last 12 years.",
    }),
    "We have gone from first to 13th in the world in wages in the last 12 years",
  );
  assert.equal(
    slideTitleForPage({
      title: "United States",
      currentClaim: "We're the United States of America.",
    }),
    "We're the United States of America",
  );
  assert.equal(
    slideTitleForPage({
      title: "I think the principal issue that separates me is that",
      currentClaim:
        "I think the principal issue that separates me is that 5.5 million people came together on their own and put me on the ballot.",
    }),
    "5.5 million people came together",
  );
  const many = renderSlideFrameHtml({
    id: "topic-pair-keys",
    title: "Eiffel Tower",
    facts: [{ text: "The tower opened in 1889.", sourceUrl: "https://en.wikipedia.org/wiki/Eiffel_Tower" }],
    presentation: {
      images: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ url: `https://example.com/${n}.jpg`, alt: `Tower view ${n}` })),
    },
  });
  assert.match(many, /View 8 images/);
  assert.match(many, /role="dialog"/);
  assert.doesNotMatch(many, /[—–]/);
});
