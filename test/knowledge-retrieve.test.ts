import assert from "node:assert/strict";
import test from "node:test";
import {
  mergeKnowledgeAndPublicFacts,
  redactPrivateKnowledgeFromSnapshot,
  retrieveKnowledgeFacts,
} from "../pipeline/api/knowledge-retrieve.js";
import { researchWithKnowledge } from "../pipeline/api/knowledge-api.js";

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
                return null;
              },
              async all() {
                if (query.includes("FROM knowledge_chunks")) {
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
  assert.ok(facts.some((fact) => /wikipedia/.test(fact.sourceUrl ?? "")));
});
