import assert from "node:assert/strict";
import test from "node:test";
import {
  chooseSlideLayout,
  collectSlideImages,
  renderSlideFrameHtml,
  slidePartsForPage,
  slideTitleForPage,
} from "../web/live/slide-layouts.js";
import { extractDatapointsForPage, shouldSkipWikiFile, wikiTitlesForPage } from "../web/live/topic-presentation.js";
import { shouldSkipWikiFile as skipFromLayouts } from "../web/live/slide-layouts.js";

test("a university slide prefers a campus photo and keeps the face uncropped", () => {
  const page = {
    id: "washu-campus",
    title: "Washington University in St. Louis",
    facts: [{ text: "Washington University in St. Louis is a private research university." }],
    presentation: {
      images: [
        { url: "https://upload.wikimedia.org/wikipedia/commons/e/e1/WGEliot.jpg", alt: "William Greenleaf Eliot", width: 480, height: 640 },
        { url: "https://upload.wikimedia.org/wikipedia/commons/c/c2/Brookings_Hall_during_sunset.jpg", alt: "Brookings Hall during sunset", width: 1600, height: 900 },
        { url: "https://upload.wikimedia.org/wikipedia/commons/d/d3/WashU_Danforth_Campus.jpg", alt: "Danforth Campus", width: 1200, height: 900 },
      ],
    },
  };
  const html = renderSlideFrameHtml(page, { title: page.title });
  const lead = html.match(/<img class="topic-slide__img" src="([^"]+)"/);
  assert.match(lead?.[1] ?? "", /Brookings_Hall_during_sunset|WashU_Danforth_Campus/);
  assert.match(html, /--photo-ratio:/);
});

test("wide wordmarks and charts stay out of square tiles", () => {
  const page = {
    id: "crop",
    facts: [{ text: "A cited fact about the campus." }],
    presentation: {
      images: [
        { url: "https://upload.wikimedia.org/wikipedia/commons/a/a1/Campus_photo.jpg", alt: "Campus photo", width: 800, height: 1000 },
        { url: "https://upload.wikimedia.org/wikipedia/commons/b/b2/WHICH_LOGO_POS_RGB.jpg", alt: "Which logo", width: 1200, height: 280 },
        { url: "https://upload.wikimedia.org/wikipedia/commons/c/c3/Income_chart.jpg", alt: "Income chart", width: 1400, height: 700 },
      ],
    },
  };
  const html = renderSlideFrameHtml(page, { title: "Campus" });
  assert.match(html, /Campus_photo/);
  assert.doesNotMatch(html, /WHICH_LOGO/);
  assert.doesNotMatch(html, /Income_chart/);
  assert.match(html, /slide-layout--image-split|slide-layout--image-wide|slide-layout--data/);
});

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

test("a knowledge question title stays on the slide instead of the spoken sentence", () => {
  assert.equal(
    slideTitleForPage({
      title: "Do landlords require renters insurance",
      currentClaim: "A lot of younger customers rent, and they assume their landlord's policy covers their belongings.",
      claims: [{ text: "A lot of younger customers rent, and they assume their landlord's policy covers their belongings." }],
      facts: [{
        text: "Landlords are allowed to set renters insurance as a condition of the lease.",
        sourceTitle: "Do landlords require renters insurance?",
        provider: "knowledge",
      }],
    }),
    "Do landlords require renters insurance",
  );
});

test("knowledge slide titles drop the site suffix and never stay a single word", () => {
  assert.equal(
    slideTitleForPage({
      title: "Mutual",
      currentClaim: "Roadside assistance covers towing.",
      facts: [{
        text: "Roadside assistance can cover towing when the car will not start.",
        sourceTitle: "24 Hour Roadside Assistance | Liberty Mutual",
        provider: "knowledge",
      }],
    }),
    "24 Hour Roadside Assistance",
  );
});

test("slide titles ignore a bare source site name", () => {
  assert.equal(
    slideTitleForPage({
      title: "Apollo 11",
      currentClaim: "Apollo 11 landed the first humans on the Moon in July 1969.",
      facts: [{
        text: "Apollo 11 was the American spaceflight that first landed humans on the Moon.",
        sourceTitle: "Wikipedia",
      }],
    }),
    "Apollo 11 landed the first humans on the Moon in July 1969",
  );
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
  assert.equal(shouldSkipWikiFile("File:WHICH_LOGO_POS_RGB.jpg"), true);
  assert.equal(shouldSkipWikiFile("File:Consumers_Association_chart.png"), true);
  assert.equal(shouldSkipWikiFile("File:Lunar_site_selection_globe.jpg"), true);
  assert.equal(shouldSkipWikiFile("File:Apollo_11_Landing_Site_&_West_Crater.png"), true);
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
    extractDatapointsForPage({
      title: "Cold War",
      currentClaim: "We're living in a new world after the Cold War, and what works in this new world is a commitment to invest in American jobs.",
      facts: [{ text: "The U.S. unemployment rate peaked near 7.8 percent in June 1992." }],
    }).length,
    0,
  );
  const repeated = renderSlideFrameHtml(
    {
      title: "I was not put on the ballot by either of the two parties",
      currentClaim: "I was not put on the ballot by either of the two parties.",
      facts: [{ text: "Ross Perot ran as an independent in 1992." }],
    },
    {
      title: "I was not put on the ballot by either of the two parties",
      hook: "I was not put on the ballot by either of the two parties.",
    },
  );
  assert.doesNotMatch(repeated, /spoken-hook/);
  const continuedQuote = renderSlideFrameHtml(
    {
      title: "Since Mr. Bush and Mr. Reagan",
      currentClaim: "Since Mr. Bush and Mr. Reagan have been in.",
      facts: [{ text: "George H. W. Bush was president from 1989 to 1993." }],
    },
    {
      title: "Since Mr. Bush and Mr. Reagan",
      hook: "Since Mr. Bush and Mr. Reagan have been in.",
    },
  );
  assert.doesNotMatch(continuedQuote, /spoken-hook/);
  const containedQuote = renderSlideFrameHtml(
    {
      title: "5.5 million people came together",
      currentClaim: "5.5 million people came together.",
      facts: [{ text: "Ross Perot ran as an independent in 1992." }],
    },
    {
      title: "5.5 million people came together",
      hook: "I think the principal issue that separates me is that 5.5 million people came together on their own.",
    },
  );
  assert.doesNotMatch(containedQuote, /spoken-hook/);
  const coldWar = renderSlideFrameHtml(
    {
      title: "Cold War",
      currentClaim:
        "We're living in a new world after the Cold War, and what works in this new world is a commitment to invest in American jobs.",
      facts: [
        {
          text: "The U.S. unemployment rate peaked near 7.8 percent in June 1992.",
          sourceUrl: "https://fred.stlouisfed.org/series/UNRATE",
        },
        {
          text: "BLS publishes national and state employment and wage statistics.",
          sourceUrl: "https://www.bls.gov/data/",
        },
      ],
    },
    { title: "Cold War", keyFact: "The U.S. unemployment rate peaked near 7.8 percent in June 1992." },
  );
  assert.doesNotMatch(coldWar, /7\.8/);
  assert.doesNotMatch(coldWar, /fred\.stlouisfed\.org/);
  assert.match(coldWar, /BLS publishes/);
  assert.match(coldWar, /bls\.gov/);
  const dated = renderSlideFrameHtml(
    {
      title: "5.5 million people came together",
      currentClaim: "5.5 million people came together on their own and put me on the ballot.",
      facts: [
        {
          text: "Perot ran in 1992 as an independent after a nationwide petition drive.",
          sourceUrl: "https://www.debates.org/voter-education/debate-transcripts/october-11-1992-first-half-debate-transcript/",
        },
      ],
    },
    { title: "5.5 million people came together" },
  );
  assert.match(dated, /Perot ran in 1992/);
  assert.match(dated, /debates\.org/);
  const bush = renderSlideFrameHtml(
    {
      title: "Since Mr. Bush and Mr. Reagan",
      currentClaim: "Since Mr. Bush and Mr. Reagan have been in.",
      facts: [
        {
          text: "This claim was spoken in the opening of the 11 Oct 1992 presidential debate in St. Louis.",
          sourceUrl: "https://www.debates.org/",
        },
      ],
    },
    {
      title: "Since Mr. Bush and Mr. Reagan",
      hook: "Since Mr. Bush and Mr. Reagan have been in.",
    },
  );
  assert.match(bush, /have been in/);
  assert.doesNotMatch(bush, /spoken-hook/);
  assert.equal(
    slideTitleForPage({
      title: "Since Mr. Bush and Mr. Reagan have",
      currentClaim: "Since Mr. Bush and Mr. Reagan have been in.",
    }),
    "Since Mr. Bush and Mr. Reagan",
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

test("slide copy drops a repeated title and duplicate source chips", () => {
  const html = renderSlideFrameHtml({
    id: "everest",
    title: "Mount Everest",
    facts: [
      {
        text: "Mount Everest is Earth's highest mountain above sea level.",
        sourceTitle: "Mount Everest",
        sourceUrl: "https://en.wikipedia.org/wiki/Mount_Everest",
      },
      {
        text: "It lies in the Mahalangur Himal sub-range of the Himalayas.",
        sourceTitle: "Mount Everest",
        sourceUrl: "https://en.wikipedia.org/wiki/Mount_Everest#Geography",
      },
    ],
  });
  assert.match(html, /Earth(?:'|&#39;)s highest mountain above sea level/);
  assert.match(html, /Sources:/);
  assert.equal((html.match(/>Wikipedia</g) ?? []).length, 1);
  assert.doesNotMatch(html, /Source: Wikipedia/);
  const multi = renderSlideFrameHtml({
    id: "washu-sources",
    title: "Washington University in St. Louis",
    facts: [
      {
        text: "Washington University in St. Louis is a private research university.",
        sourceUrl: "https://en.wikipedia.org/wiki/Washington_University_in_St._Louis",
      },
      {
        text: "The university publishes campus visit information for guests.",
        sourceUrl: "https://wustl.edu/visit",
        sourceTitle: "Company website",
        citationLabel: "Company website",
      },
    ],
  });
  assert.match(multi, /Sources:/);
  assert.match(multi, />Wikipedia<\/a>, <a[^>]*>Company website<\/a>/);
  assert.equal((multi.match(/href="https:\/\/en\.wikipedia\.org\/wiki\/Washington_University_in_St\._Louis"/g) ?? []).length, 1);
  assert.equal((multi.match(/href="https:\/\/wustl\.edu\/visit"/g) ?? []).length, 1);
  const reef = renderSlideFrameHtml({
    id: "reef",
    title: "Great Barrier Reef",
    facts: [{
      text: "The Great Barrier Reef is the world's largest coral reef system.",
      sourceTitle: "Great Barrier Reef",
      sourceUrl: "https://en.wikipedia.org/wiki/Great_Barrier_Reef",
    }],
  });
  assert.match(reef, /world(?:'|&#39;)s largest coral reef system/i);
  assert.doesNotMatch(reef, /The Great Barrier Reef is the world/);
  const liveMismatch = renderSlideFrameHtml({
    id: "washu-live",
    title: "Washington University",
    currentClaim:
      "which is taking place before an audience here in the athletic complex on the campus of Washington University in St. Louis, Missouri.",
    facts: [
      {
        text: "The brand name is used by the Consumers' Association, a registered charity and company limited by guarantee that owns several businesses, including Which?",
        sourceTitle: "Which?",
        sourceUrl: "https://en.wikipedia.org/wiki/Which%3F",
      },
    ],
  });
  assert.doesNotMatch(liveMismatch, /Consumers/);
  assert.match(liveMismatch, /Washington University/);
  const mismatched = renderSlideFrameHtml({
    id: "washu",
    title: "Washington University",
    currentClaim: "Washington University",
    facts: [
      {
        text: "Which? is a British brand that publishes product reviews.",
        sourceTitle: "Which?",
        sourceUrl: "https://en.wikipedia.org/wiki/Which%3F",
      },
    ],
  });
  assert.doesNotMatch(mismatched, /British brand/);
  const mismatchedHelper = renderSlideFrameHtml(
    {
      id: "washu",
      title: "Washington University",
      currentClaim: "Washington University",
      facts: [
        {
          text: "Which? is a British brand that publishes product reviews.",
          sourceTitle: "Which?",
          sourceUrl: "https://en.wikipedia.org/wiki/Which%3F",
        },
      ],
    },
    { keyFact: "is a British brand that publishes product reviews." },
  );
  assert.doesNotMatch(mismatchedHelper, /British brand/);
  assert.deepEqual(
    wikiTitlesForPage({
      title: "Washington University",
      currentClaim: "Washington University",
      facts: [{
        text: "Which? is a British brand that publishes product reviews.",
        sourceTitle: "Which?",
        sourceUrl: "https://en.wikipedia.org/wiki/Which%3F",
      }],
    }),
    ["Washington University"],
  );
  const related = renderSlideFrameHtml({
    id: "moon",
    title: "Moon walk",
    currentClaim: "Moon walk",
    facts: [{
      text: "Aldrin walked on the Moon during Apollo 11.",
      sourceTitle: "Apollo 11",
      sourceUrl: "https://en.wikipedia.org/wiki/Apollo_11",
    }],
  });
  assert.match(related, /Aldrin walked on the Moon/);
});
