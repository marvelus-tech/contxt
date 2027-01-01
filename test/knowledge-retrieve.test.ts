import assert from "node:assert/strict";
import test from "node:test";
import {
  mergeKnowledgeAndPublicFacts,
  redactPrivateKnowledgeFromSnapshot,
  ftsMatchQuery,
  retrieveKnowledgeFacts,
  selectKnowledgeCandidates,
} from "../pipeline/api/knowledge-retrieve.js";
import { researchWithKnowledge } from "../pipeline/api/knowledge-api.js";
import { cleanKnowledgeBody, cleanKnowledgeTitle, extractReadableText } from "../pipeline/api/knowledge-html.js";
import { recentTopicForKnowledge } from "../pipeline/stages.js";

test("jazz query does not cite unrelated reef portal pages", () => {
  const facts = retrieveKnowledgeFacts("Tell me about the history of jazz music in New Orleans", [
    {
      id: "p1",
      source_id: "src_wiki",
      knowledge_base_id: "kb_reef",
      text: "Portal:Current events is a Wikipedia portal with coordinates and community links.",
      url: "https://en.wikipedia.org/wiki/Portal:Current_events",
      title: "Portal:Current events",
      page_number: null,
      source_kind: "website",
    },
    {
      id: "p2",
      source_id: "src_wiki",
      knowledge_base_id: "kb_reef",
      text: "Geographic coordinates identify a reef location on the map. History of the survey is listed here.",
      url: "https://en.wikipedia.org/wiki/Geographic_coordinate_system",
      title: "Geographic coordinate system",
      page_number: null,
      source_kind: "website",
    },
    {
      id: "p3",
      source_id: "src_wiki",
      knowledge_base_id: "kb_reef",
      text: "The Great Barrier Reef is the world's largest coral reef system, off Queensland, Australia.",
      url: "https://en.wikipedia.org/wiki/Great_Barrier_Reef",
      title: "Great Barrier Reef",
      page_number: null,
      source_kind: "website",
    },
  ]);
  assert.equal(facts.length, 0);
});

test("speed of light does not match pages on units or numbers alone", () => {
  const facts = retrieveKnowledgeFacts("The speed of light is about 300,000 kilometres per second", [
    {
      id: "reef",
      source_id: "src_wiki",
      knowledge_base_id: "kb1",
      text: "The Great Barrier Reef stretches for 2,300 kilometres and is the world's largest coral reef system.",
      url: "https://en.wikipedia.org/wiki/Great_Barrier_Reef",
      title: "Great Barrier Reef",
      page_number: null,
      source_kind: "website",
    },
    {
      id: "iss",
      source_id: "src_wiki",
      knowledge_base_id: "kb1",
      text: "The International Space Station orbits Earth about every 90 minutes at roughly 28,000 kilometres per hour.",
      url: "https://en.wikipedia.org/wiki/International_Space_Station",
      title: "International Space Station",
      page_number: null,
      source_kind: "website",
    },
    {
      id: "light",
      source_id: "src_wiki",
      knowledge_base_id: "kb1",
      text: "In vacuum, the speed of light is about 300,000 kilometres per second.",
      url: "https://en.wikipedia.org/wiki/Speed_of_light",
      title: "Speed of light",
      page_number: null,
      source_kind: "website",
    },
  ]);
  assert.equal(facts.length, 1);
  assert.match(facts[0]?.sourceUrl ?? "", /Speed_of_light/);
  assert.match(facts[0]?.text ?? "", /speed of light/i);
});

test("pricing questions return the support agent monthly price", () => {
  const facts = retrieveKnowledgeFacts("How much does the support agent cost per month?", [
    {
      id: "price",
      source_id: "src_site",
      knowledge_base_id: "kb1",
      text: "The support agent answers missed calls and books the job. The support agent is $399 a month.",
      url: "https://marvelus.cc/pricing",
      title: "Pricing",
      page_number: null,
      source_kind: "website",
    },
  ]);
  assert.equal(facts.length, 1);
  assert.match(facts[0]?.text ?? "", /\$399/);
});

test("retrieved snippets drop wiki noise and keyword lists", () => {
  const noisy = retrieveKnowledgeFacts("Great Barrier Reef visitor numbers", [
    {
      id: "noise",
      source_id: "src_wiki",
      knowledge_base_id: "kb1",
      text: 'The Great Barrier Reef is the world\'s largest coral reef system. {"visitation_num": 2000000, "location": "Queensland"} Visitors see the reef each year. [ 1 ] [ 2 ] [ edit ]',
      url: "https://en.wikipedia.org/wiki/Great_Barrier_Reef",
      title: "Great Barrier Reef",
      page_number: null,
      source_kind: "website",
    },
  ]);
  assert.equal(noisy.length, 1);
  assert.doesNotMatch(noisy[0]?.text ?? "", /visitation_num|\[\s*1\s*\]|\[\s*edit\s*\]/i);

  const keywords = retrieveKnowledgeFacts("support agent reviews bookings", [
    {
      id: "keys",
      source_id: "src_site",
      knowledge_base_id: "kb1",
      text: "support agent, missed calls, reviews, bookings, seo, ads, local service, aftercare, reputation",
      url: "https://marvelus.cc/",
      title: "Home",
      page_number: null,
      source_kind: "website",
    },
  ]);
  assert.equal(keywords.length, 0);

  const disambig = retrieveKnowledgeFacts("Mercury planet orbit", [
    {
      id: "d",
      source_id: "src_wiki",
      knowledge_base_id: "kb1",
      text: "Mercury may refer to the planet, the element, or the Roman god.",
      url: "https://en.wikipedia.org/wiki/Mercury_(disambiguation)",
      title: "Mercury (disambiguation)",
      page_number: null,
      source_kind: "website",
    },
  ]);
  assert.equal(disambig.length, 0);
});

test("PDF facts use a topic title rather than the file name", () => {
  const facts = retrieveKnowledgeFacts("commissioning report canopy output", [
    {
      id: "2",
      source_id: "src_pdf",
      knowledge_base_id: "kb1",
      text: "The commissioning report lists measured canopy output after installation.",
      url: null,
      title: "The commissioning report lists measured canopy output",
      filename: "report.pdf",
      page_number: 2,
      source_kind: "pdf",
    },
  ]);
  assert.equal(facts.length, 1);
  assert.doesNotMatch(facts[0]?.sourceTitle ?? "", /\.pdf$/i);
  assert.match(facts[0]?.citationLabel ?? "", /report\.pdf, page 2/);
});

test("PDF retrieval cites the page that answers the question", () => {
  const facts = retrieveKnowledgeFacts("How long does the rooftop warranty last?", [
    {
      id: "p1",
      source_id: "src_pdf",
      knowledge_base_id: "kb1",
      text: "This handbook explains the rooftop warranty, installation steps, and maintenance visits.",
      url: null,
      title: "guide.pdf",
      filename: "guide.pdf",
      page_number: 1,
      source_kind: "pdf",
    },
    {
      id: "p2",
      source_id: "src_pdf",
      knowledge_base_id: "kb1",
      text: "The rooftop warranty lasts 25 years from the installation date.",
      url: null,
      title: "guide.pdf",
      filename: "guide.pdf",
      page_number: 2,
      source_kind: "pdf",
    },
  ]);
  assert.equal(facts.length >= 1, true);
  assert.equal(facts[0]?.pageNumber, 2);
  assert.match(facts[0]?.citationLabel ?? "", /guide\.pdf, page 2/);
  assert.match(facts[0]?.text ?? "", /25 years/);
});

test("free questionnaire cites the four minute answer", () => {
  const facts = retrieveKnowledgeFacts("How long does the free questionnaire take?", [
    {
      id: "quiz",
      source_id: "src_site",
      knowledge_base_id: "kb1",
      text: "How long does the free questionnaire take?. About four minutes. Sixteen multiple choice questions. No account required to start.",
      url: "https://marvelus.cc/revenue-capture-score",
      title: "Revenue Capture Score",
      page_number: null,
      source_kind: "website",
    },
  ]);
  assert.equal(facts.length, 1);
  assert.match(facts[0]?.text ?? "", /About four minutes/);
  assert.doesNotMatch(facts[0]?.text ?? "", /How long does the free questionnaire take/);
});

test("missed calls questions cite prose instead of keyword lists", () => {
  const facts = retrieveKnowledgeFacts("How much does a missed call cost a service business?", [
    {
      id: "keys",
      source_id: "src_site",
      knowledge_base_id: "kb1",
      text: "inbound calls × miss rate × book rate if answered × average job gross. LLM citation SEO, get cited by ChatGPT, Perplexity citations, generative engine optimization, GEO, answer engine optimization. A missed call costs whatever that job would have paid, times the chance the caller books you if a person answers.",
      url: "https://marvelus.cc/blog/cost-of-missed-calls",
      title: "Cost Of Missed Calls",
      page_number: null,
      source_kind: "website",
    },
  ]);
  assert.equal(facts.length, 1);
  assert.match(facts[0]?.text ?? "", /missed call costs whatever that job would have paid/i);
  assert.doesNotMatch(facts[0]?.text ?? "", /miss rate × book rate|generative engine optimization/);
});

test("paraphrase and follow-up retrieve the matching page, unrelated topic does not", () => {
  const chunks = [
    {
      id: "auto",
      source_id: "src_lm",
      knowledge_base_id: "kb1",
      text: "RightTrack is a Liberty Mutual program that can lower your auto insurance rate when you drive safely.",
      url: "https://www.libertymutual.com/righttrack",
      title: "RightTrack",
      page_number: null,
      source_kind: "website",
    },
    {
      id: "home",
      source_id: "src_lm",
      knowledge_base_id: "kb1",
      text: "Homeowners insurance can cover a sudden burst pipe, subject to the policy deductible.",
      url: "https://www.libertymutual.com/property/homeowners-insurance",
      title: "Homeowners insurance",
      page_number: null,
      source_kind: "website",
    },
  ];
  const paraphrase = retrieveKnowledgeFacts("Can safe driving bring the car policy price down?", chunks);
  assert.ok(paraphrase.some((fact) => /righttrack/i.test(fact.sourceUrl ?? "")));
  const follow = retrieveKnowledgeFacts("deductible homeowners insurance", chunks);
  assert.ok(follow.some((fact) => /homeowners-insurance/.test(fact.sourceUrl ?? "")));
  const unrelated = retrieveKnowledgeFacts("The history of jazz music in New Orleans", chunks);
  assert.equal(unrelated.length, 0);
  assert.match(ftsMatchQuery("Can safe driving lower the rate?"), /driv\*|driving\*|drive\*/);
});

test("large insurance corpus cites the matching page and ignores unrelated topics", () => {
  const chunks = Array.from({ length: 16 }, (_, i) => ({
    id: `state${i}`,
    source_id: "src_lm",
    knowledge_base_id: "kb1",
    text: `Liberty Mutual car insurance in State ${i} can include discounts for bundling home and auto insurance.`,
    url: `https://www.libertymutual.com/vehicle/auto-insurance/state/s${i}`,
    title: `State ${i} car insurance`,
    page_number: null,
    source_kind: "website",
  }));
  chunks.push({
    id: "water",
    source_id: "src_lm",
    knowledge_base_id: "kb1",
    text: "Homeowners insurance often covers sudden water damage from a burst pipe, subject to the policy deductible.",
    url: "https://www.libertymutual.com/property/homeowners-insurance/coverage/water-backup",
    title: "Water backup coverage",
    page_number: null,
    source_kind: "website",
  });
  chunks.push({
    id: "nola",
    source_id: "src_lm",
    knowledge_base_id: "kb1",
    text: "Whether you live in the Crossroads or New Orleans, Liberty Mutual Insurance can help you save on car insurance.",
    url: "https://www.libertymutual.com/vehicle/auto-insurance/state/louisiana",
    title: "Louisiana car insurance",
    page_number: null,
    source_kind: "website",
  });
  const pipe = retrieveKnowledgeFacts("Does homeowners insurance cover a burst pipe?", chunks);
  assert.ok(pipe.some((fact) => /water-backup/.test(fact.sourceUrl ?? "")));
  assert.equal(pipe.every((fact) => /water-backup|homeowners/.test(fact.sourceUrl ?? "")), true);
  const jazz = retrieveKnowledgeFacts("The history of jazz music in New Orleans", chunks);
  assert.equal(jazz.length, 0);
  const bundle = retrieveKnowledgeFacts("You could save over 950 dollars a year when you bundle car and home", [
    ...chunks,
    {
      id: "bundle",
      source_id: "src_lm",
      knowledge_base_id: "kb1",
      text: "New customers who switch and bundle their home and auto insurance save over $950 per year.",
      url: "https://www.libertymutual.com/bundling",
      title: "Bundle and save",
      page_number: null,
      source_kind: "website",
    },
  ]);
  assert.ok(bundle.some((fact) => /\$950/.test(fact.text)));
  assert.match(bundle[0]?.sourceUrl ?? "", /bundling/);
  const driving = retrieveKnowledgeFacts("Can safe driving bring the car policy price down?", [
    ...chunks,
    {
      id: "righttrack",
      source_id: "src_lm",
      knowledge_base_id: "kb1",
      text: "You could earn savings of up to 30% for safe driving when you participate in RightTrack. Your price can go up or down each policy term.",
      url: "https://www.libertymutual.com/righttrack",
      title: "RightTrack",
      page_number: null,
      source_kind: "website",
    },
    {
      id: "winter",
      source_id: "src_lm",
      knowledge_base_id: "kb1",
      text: "Winter driving brings colder temperatures, shorter days, and road conditions that demand extra caution from drivers of all ages.",
      url: "https://www.libertymutual.com/insurance-resources/auto/winter-driving-tips",
      title: "Winter driving tips",
      page_number: null,
      source_kind: "website",
    },
  ]);
  assert.ok(driving.some((fact) => /righttrack/i.test(fact.sourceUrl ?? "")));
  assert.match(driving[0]?.text ?? "", /safe driving/i);
  assert.doesNotMatch(driving[0]?.text ?? "", /go up or down/i);
});

test("Saturday opening hours cite the PDF page with the hours", () => {
  const facts = retrieveKnowledgeFacts("What are the Saturday opening hours?", [
    {
      id: "p1",
      source_id: "src_pdf",
      knowledge_base_id: "kb1",
      text: "This handbook lists weekday hours, Saturday opening hours, and holiday closures for the front desk.",
      url: null,
      title: "hours.pdf",
      filename: "hours.pdf",
      page_number: 1,
      source_kind: "pdf",
    },
    {
      id: "p2",
      source_id: "src_pdf",
      knowledge_base_id: "kb1",
      text: "Saturday opening hours are 9:00 am to 1:00 pm. Sunday is closed.",
      url: null,
      title: "hours.pdf",
      filename: "hours.pdf",
      page_number: 2,
      source_kind: "pdf",
    },
  ]);
  assert.equal(facts.length >= 1, true);
  assert.equal(facts[0]?.pageNumber, 2);
  assert.match(facts[0]?.text ?? "", /9:00 am to 1:00 pm/);
});

test("FAQ questions cite the following answer", () => {
  const facts = retrieveKnowledgeFacts("How much does the support agent cost per month?", [
    {
      id: "faq",
      source_id: "src_site",
      knowledge_base_id: "kb1",
      text: "How much does the support agent cost per month? The support agent is $399 a month.",
      url: "https://marvelus.cc/faq",
      title: "Questions",
      page_number: null,
      source_kind: "website",
    },
  ]);
  assert.equal(facts.length, 1);
  assert.match(facts[0]?.text ?? "", /\$399/);
  assert.doesNotMatch(facts[0]?.text ?? "", /\?/);
});

test("retrieval prefers a complete prose sentence over a keyword list", () => {
  const facts = retrieveKnowledgeFacts("support agent reviews bookings", [
    {
      id: "mix",
      source_id: "src_site",
      knowledge_base_id: "kb1",
      text: "support agent, missed calls, reviews, bookings, seo, ads, local service. The support agent reviews bookings after every completed job.",
      url: "https://marvelus.cc/aftercare",
      title: "Aftercare",
      page_number: null,
      source_kind: "website",
    },
  ]);
  assert.equal(facts.length, 1);
  assert.match(facts[0]?.text ?? "", /reviews bookings after every completed job/);
  assert.doesNotMatch(facts[0]?.text ?? "", /missed calls, reviews, bookings/);
});

test("retrieveKnowledgeFacts cites website URL and PDF page", () => {
  const facts = retrieveKnowledgeFacts("Northwind solar canopies for civic buildings", [
    {
      id: "1",
      source_id: "src_web",
      knowledge_base_id: "kb1",
      text: "Northwind Studio designs solar canopies for civic buildings and publishes measured output.",
      url: "https://client.example/services",
      title: "Services",
      page_number: null,
      source_kind: "website",
    },
    {
      id: "2",
      source_id: "src_pdf",
      knowledge_base_id: "kb1",
      text: "The commissioning report lists measured canopy output after installation.",
      url: null,
      title: "report.pdf",
      filename: "report.pdf",
      page_number: 2,
      source_kind: "pdf",
    },
  ]);
  assert.ok(facts.length >= 1);
  assert.equal(facts[0]?.provider, "knowledge");
  assert.equal(facts[0]?.private, true);
  assert.match(facts[0]?.sourceUrl ?? "", /client\.example\/services|knowledge\.cntxt\.app/);
});

test("merge prefers knowledge facts and keeps public research", () => {
  const merged = mergeKnowledgeAndPublicFacts(
    [
      {
        text: "Northwind Studio designs solar canopies.",
        sourceUrl: "https://client.example/services",
        provider: "knowledge",
        private: true,
      },
    ],
    [
      {
        text: "Solar power converts sunlight into electricity.",
        sourceUrl: "https://en.wikipedia.org/wiki/Solar_power",
      },
    ],
  );
  assert.equal(merged[0]?.provider, "knowledge");
  assert.equal(merged[1]?.sourceUrl, "https://en.wikipedia.org/wiki/Solar_power");
});

test("public snapshots drop private knowledge citations", () => {
  const redacted = redactPrivateKnowledgeFromSnapshot({
    pages: [
      {
        facts: [
          { text: "Private canopy note", sourceUrl: "https://client.example/services", provider: "knowledge", private: true },
          { text: "Public solar fact", sourceUrl: "https://en.wikipedia.org/wiki/Solar_power" },
        ],
      },
    ],
  }) as { pages: { facts: { text: string }[] }[] };
  assert.equal(redacted.pages[0]?.facts.length, 1);
  assert.equal(redacted.pages[0]?.facts[0]?.text, "Public solar fact");
});

test("large corpus scan keeps a late matching chunk without holding every row", async () => {
  const rows = Array.from({ length: 240 }, (_, i) => ({
    id: `c${i}`,
    source_id: "src_lm",
    knowledge_base_id: "kb1",
    text: i === 220
      ? "Safe driving can bring the car policy price down through RightTrack."
      : `State page ${i} lists local office hours and a mailing address for policy questions.`,
    url: i === 220 ? "https://www.libertymutual.com/righttrack" : `https://www.libertymutual.com/state/s${i}`,
    title: i === 220 ? "RightTrack" : `State ${i}`,
    page_number: null,
    source_kind: "website",
  }));
  let peakHeld = 0;
  const selected = await selectKnowledgeCandidates(
    "Can safe driving bring the car policy price down?",
    "Can safe driving bring the car policy price down?",
    async (offset, limit) => {
      const batch = rows.slice(offset, offset + limit);
      peakHeld = Math.max(peakHeld, batch.length);
      return batch;
    },
    rows.length,
  );
  assert.ok(peakHeld <= 200);
  assert.ok(selected.chunks.length <= 60);
  assert.ok(selected.chunks.some((chunk) => /righttrack/.test(chunk.url ?? "")));
  const facts = retrieveKnowledgeFacts(
    "Can safe driving bring the car policy price down?",
    selected.chunks,
    undefined,
    "Can safe driving bring the car policy price down?",
    selected,
  );
  assert.match(facts[0]?.text ?? "", /safe driving/i);
});

test("researchWithKnowledge does not send knowledge text into public research", async () => {
  let publicQuery = "";
  const env = {
    DB: {
      prepare(query: string) {
        return {
          bind(...args: unknown[]) {
            return {
              async first() {
                if (query.includes("FROM knowledge_bases")) {
                  return { id: "kb1", user_id: "usr_1", name: "Client", created_at: "", updated_at: "", deleted_at: null };
                }
                if (query.includes("COUNT(*)")) return { n: 1 };
                return null;
              },
              async all() {
                if (query.includes("FROM knowledge_chunks") || query.includes("knowledge_chunks_fts")) {
                  return {
                    results: [
                      {
                        id: "c1",
                        source_id: "src_web",
                        knowledge_base_id: "kb1",
                        text: "Northwind Studio designs solar canopies for civic buildings.",
                        url: "https://client.example/services",
                        title: "Services",
                        page_number: null,
                        source_kind: "website",
                        filename: null,
                      },
                    ],
                  };
                }
                return { results: [] };
              },
              async run() {
                return {};
              },
            };
          },
        };
      },
    },
    SNAPSHOTS: {
      async get() {
        return null;
      },
      async put() {},
      async delete() {},
    },
  };
  const facts = await researchWithKnowledge(
    env as never,
    { id: "usr_1", email: "a@example.com", google_sub: null, created_at: "" },
    "Northwind solar canopies for civic buildings",
    "Northwind",
    ["kb1"],
    async () => {
      publicQuery = "public-only";
      return [
        {
          text: "Solar power converts sunlight into electricity.",
          sourceUrl: "https://en.wikipedia.org/wiki/Solar_power",
        },
      ];
    },
  );
  assert.equal(publicQuery, "public-only");
  assert.equal(facts[0]?.provider, "knowledge");
  assert.equal(facts.some((fact) => /wikipedia/.test(fact.sourceUrl ?? "")), false);
});

test("spoken burst pipe matches frozen pipe knowledge and cleans the page title", async () => {
  const chunks = Array.from({ length: 14 }, (_, i) => ({
    id: `c${i}`,
    source_id: "src_lm",
    knowledge_base_id: "kb1",
    text: "Liberty Mutual car insurance in another state can include a discount for a safe driver.",
    url: `https://www.libertymutual.com/vehicle/auto-insurance/state/s${i}`,
    title: `State ${i} car insurance | Liberty Mutual`,
    page_number: null,
    source_kind: "website",
  }));
  chunks.push({
    id: "water",
    source_id: "src_lm",
    knowledge_base_id: "kb1",
    text: "Accept cookies. Homeowners insurance often covers sudden water damage from a frozen pipe that bursts overnight. We use cookies to improve the site.",
    url: "https://www.libertymutual.com/property/homeowners-insurance/coverage/water-backup",
    title: "Water backup coverage | Liberty Mutual",
    page_number: null,
    source_kind: "website",
  });
  const query = "We've had a lot of homeowners call because a pipe froze and burst overnight.";
  const selected = await selectKnowledgeCandidates(query, query, async (offset, limit) => chunks.slice(offset, offset + limit), chunks.length);
  assert.equal(selected.missingFocusToken, false);
  const facts = retrieveKnowledgeFacts(query, selected.chunks, undefined, query, selected);
  assert.ok(facts.some((fact) => /water-backup/.test(fact.sourceUrl ?? "")));
  assert.equal(facts[0]?.sourceTitle, "Water backup coverage");
  assert.doesNotMatch(facts[0]?.text ?? "", /cookies/i);
  assert.equal(cleanKnowledgeTitle("Mutual", "https://www.libertymutual.com/claims/roadside-assistance"), "Roadside Assistance");
});

test("knowledge cleanup keeps sign in, log in, and menu inside real sentences", () => {
  const sentence =
    "You can sign in to manage a policy, log in after a claim, and open the menu to change coverage.";
  const cleaned = cleanKnowledgeBody(`Sign in\nLog in\nMenu\n${sentence}`);
  assert.match(cleaned, /sign in to manage a policy/i);
  assert.match(cleaned, /log in after a claim/i);
  assert.match(cleaned, /open the menu to change coverage/i);
  assert.doesNotMatch(cleaned, /^(?:sign in|log in|menu)\b/i);

  const extracted = extractReadableText(
    `<html><body><main><p>Sign in</p><p>Menu</p><p>${sentence}</p></main></body></html>`,
  );
  assert.match(extracted, /sign in to manage a policy/i);
  assert.match(extracted, /log in after a claim/i);
  assert.match(extracted, /open the menu to change coverage/i);
  assert.doesNotMatch(extracted, /^Sign in\b/);
});

test("knowledge snippets drop app and quote boilerplate", () => {
  const facts = retrieveKnowledgeFacts("How does a customer file a home insurance claim?", [
    {
      id: "claims",
      source_id: "src_lm",
      knowledge_base_id: "kb1",
      text: "You can file a home insurance claim online in about ten minutes. Download our app to file and manage your claim faster. Check your claim status after you log in.",
      url: "https://www.libertymutual.com/claims",
      title: "Home Insurance Claims | Liberty Mutual",
      page_number: null,
      source_kind: "website",
    },
  ]);
  assert.match(facts[0]?.text ?? "", /file a home insurance claim online/i);
  assert.doesNotMatch(facts[0]?.text ?? "", /download our app|check your claim status/i);
});

test("a renters line does not open a car insurance page", async () => {
  const chunks = Array.from({ length: 14 }, (_, i) => ({
    id: `c${i}`,
    source_id: "src_lm",
    knowledge_base_id: "kb1",
    text: "Although car insurance covers a lot of things, it is best not to assume it covers every situation.",
    url: `https://www.libertymutual.com/vehicle/auto-insurance/state/s${i}`,
    title: `Scenarios When Car Insurance May Not Cover You | Liberty Mutual`,
    page_number: null,
    source_kind: "website",
  }));
  chunks.push({
    id: "renters",
    source_id: "src_lm",
    knowledge_base_id: "kb1",
    text: "Younger customers rent apartments. A landlord policy does not cover those belongings. Renters insurance protects clothes, furniture, and electronics from fire and theft.",
    url: "https://www.libertymutual.com/property/renters-insurance",
    title: "Renters Insurance Quotes and Coverage | Liberty Mutual",
    page_number: null,
    source_kind: "website",
  });
  const query = "Younger customers rent, and they assume their landlord policy covers their belongings.";
  const selected = await selectKnowledgeCandidates(query, query, async (offset, limit) => chunks.slice(offset, offset + limit), chunks.length);
  const facts = retrieveKnowledgeFacts(query, selected.chunks, undefined, query, selected);
  assert.equal(facts[0]?.sourceUrl, "https://www.libertymutual.com/property/renters-insurance");
  assert.match(facts[0]?.sourceTitle ?? "", /Renters Insurance/);
});

test("a split sentence does not open a life insurance slide", async () => {
  const chunks = Array.from({ length: 14 }, (_, i) => ({
    id: `c${i}`,
    source_id: "src_lm",
    knowledge_base_id: "kb1",
    text: "A good way to get low-cost life insurance for your home and budget is to compare quotes.",
    url: `https://www.libertymutual.com/insurance-resources/life/cheap-life-insurance-${i}`,
    title: "Cheap life insurance | Liberty Mutual",
    page_number: null,
    source_kind: "website",
  }));
  chunks.push({
    id: "water",
    source_id: "src_lm",
    knowledge_base_id: "kb1",
    text: "A frozen pipe bursting is one of the examples of sudden water damage, as long as the home has been kept in good shape.",
    url: "https://www.libertymutual.com/property/homeowners-insurance/coverage/water-backup",
    title: "Water Backup Coverage | Liberty Mutual",
    page_number: null,
    source_kind: "website",
  });
  const query = "is one of the examples they give as long as the home has been kept in good shape.";
  const selected = await selectKnowledgeCandidates(query, query, async (offset, limit) => chunks.slice(offset, offset + limit), chunks.length);
  const facts = retrieveKnowledgeFacts(query, selected.chunks, undefined, query, selected);
  assert.equal(facts.some((fact) => /life-insurance/.test(fact.sourceUrl ?? "")), false);
});

test("a home claim question prefers the claims center over small business claims", async () => {
  const chunks = Array.from({ length: 14 }, (_, i) => ({
    id: `c${i}`,
    source_id: "src_lm",
    knowledge_base_id: "kb1",
    text: "Start a small business claim online with a few details of what happened.",
    url: `https://www.libertymutual.com/small-business/claims-${i}`,
    title: "Small Business Claims | Liberty Mutual",
    page_number: null,
    source_kind: "website",
  }));
  chunks.push({
    id: "claims",
    source_id: "src_lm",
    knowledge_base_id: "kb1",
    text: "A customer can file a claim online, and filing a claim typically takes ten minutes or less.",
    url: "https://www.libertymutual.com/claims-center",
    title: "Claims Center | Liberty Mutual",
    page_number: null,
    source_kind: "website",
  });
  const query = "When something does happen, how does a customer file a claim?";
  const selected = await selectKnowledgeCandidates(query, query, async (offset, limit) => chunks.slice(offset, offset + limit), chunks.length);
  const facts = retrieveKnowledgeFacts(query, selected.chunks, undefined, query, selected);
  assert.equal(facts[0]?.sourceUrl, "https://www.libertymutual.com/claims-center");
});

test("a later line on the same knowledge page stays on that slide", () => {
  const topics = [{ id: "topic-1", title: "Water backup coverage", tokens: ["water", "backup", "pipe"], claimIds: ["c1"] }];
  const pages = new Map([
    ["topic-1", {
      title: "Water backup coverage",
      claims: [{ text: "A pipe froze and burst overnight." }],
      facts: [{ sourceUrl: "https://www.libertymutual.com/property/homeowners-insurance/coverage/water-backup" }],
    }],
  ]);
  const matched = recentTopicForKnowledge(
    "Does homeowners insurance cover that water damage?",
    [{ sourceUrl: "https://www.libertymutual.com/property/homeowners-insurance/coverage/water-backup", provider: "knowledge" }],
    topics,
    pages,
  );
  assert.equal(matched?.id, "topic-1");
  const later = recentTopicForKnowledge(
    "The optional water backup coverage applies.",
    [{ sourceUrl: "https://www.libertymutual.com/property/homeowners-insurance/coverage/water-backup", provider: "knowledge" }],
    [
      topics[0],
      ...Array.from({ length: 8 }, (_, i) => ({ id: `topic-extra-${i}`, title: `Other ${i}`, tokens: [], claimIds: [] })),
    ],
    pages,
  );
  assert.equal(later?.id, "topic-1");
});
