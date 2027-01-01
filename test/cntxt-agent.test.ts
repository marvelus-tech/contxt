import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

import {
  createCntxtAgent,
  detectSiteBaseFromLocation,
} from "../web/agent/cntxt-agent-core.js";
import { registerCntxtWebMcpTools } from "../web/agent/webmcp-register.js";
import { resolveCntxtRoute } from "../web/agent/site-routes.js";

test("detectSiteBaseFromLocation from canonical cntxt app URL", () => {
  const base = detectSiteBaseFromLocation(
    "https://marvelus-tech.github.io/cntxt/app/",
    "/cntxt/app/",
    "https://marvelus-tech.github.io/cntxt/app/",
  );
  assert.equal(base, "https://marvelus-tech.github.io/cntxt/");
});

test("resolveCntxtRoute builds absolute URLs", () => {
  const resolved = resolveCntxtRoute("https://example.test/cntxt/", "record_live");
  assert.ok(resolved);
  assert.equal(resolved.url, "https://example.test/cntxt/sessions/record/");
});

test("createCntxtAgent lists public sessions from manifest", async () => {
  const manifest = [
    { slug: "alpha", title: "Alpha talk", topicCount: 2 },
    { slug: "beta", title: "Beta call", topicCount: 1 },
  ];
  const agent = createCntxtAgent({
    siteBaseUrl: "https://example.test/cntxt/",
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith("sessions/sessions.json")) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      return new Response("missing", { status: 404 });
    },
  });
  const rows = await agent.listPublicSessions();
  assert.equal(rows.length, 2);
  assert.equal(rows[0]?.slug, "alpha");
});

test("createCntxtAgent inspectSession summarizes topics and cited facts", async () => {
  const agent = createCntxtAgent({
    siteBaseUrl: "https://example.test/cntxt/",
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith("session.json")) {
        return new Response(
          JSON.stringify({
            ingest: { title: "Team sync", durationMs: 60000, speakers: ["a", "b"], kind: "preloaded" },
            researcher: "fixture",
            researchRequests: 0,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("pages.json")) {
        return new Response(
          JSON.stringify([
            {
              id: "p1",
              topicId: "t1",
              title: "Harbor bond",
              currentClaim: "Council approved the bond",
              claims: [{ id: "c1", text: "Council approved the bond", speaker: "Alex" }],
              facts: [
                {
                  text: "Bond vote passed.",
                  sourceUrl: "https://example.org/bond",
                  sourceTitle: "City record",
                },
                { text: "No url fact", sourceUrl: "" },
              ],
            },
          ]),
          { status: 200 },
        );
      }
      return new Response("missing", { status: 404 });
    },
  });
  const inspection = await agent.inspectSession("team-sync");
  assert.equal(inspection.title, "Team sync");
  assert.equal(inspection.topicCount, 1);
  assert.equal(inspection.topics[0]?.citedFacts.length, 1);
  assert.equal(inspection.topics[0]?.citedFacts[0]?.sourceUrl, "https://example.org/bond");
});

test("invokeTool fallback matches WebMCP tool names", async () => {
  const agent = createCntxtAgent({
    siteBaseUrl: "https://example.test/cntxt/",
    fetchImpl: async () => new Response("[]", { status: 200 }),
  });
  const described = (await agent.invokeTool("cntxt_describe", {})) as { product: string };
  assert.match(described.product, /spoken-context companion/);
  const route = (await agent.invokeTool("cntxt_resolve_route", { key: "site_llms" })) as {
    url: string;
  };
  assert.equal(route.url, "https://example.test/cntxt/llms.txt");
});

test("registerCntxtWebMcpTools uses modelContext.registerTool when present", async () => {
  const calls: string[] = [];
  const fakeHost = {
    registerTool(tool: { name: string }, _options?: unknown) {
      calls.push(tool.name);
    },
  };
  const originalDocument = globalThis.document;
  (globalThis as { document: unknown }).document = { modelContext: fakeHost };

  const { surfaces } = registerCntxtWebMcpTools(async (name) => name);
  assert.ok(surfaces.includes("modelContext.registerTool"));
  assert.equal(calls.length, 9);
  assert.ok(calls.includes("cntxt_start_file_session"));
  assert.ok(calls.includes("cntxt_describe"));

  (globalThis as { document: unknown }).document = originalDocument;
});

test("footer wires agent bootstrap without blocking", async () => {
  const footer = await readFile(resolve("web/footer.js"), "utf8");
  assert.match(footer, /initCntxtAgent/);
  assert.match(footer, /\.\/agent\/cntxt-agent\.js/);
});

test("bundled cntxt-agent.js exports initCntxtAgent", async () => {
  const bundle = await readFile(resolve("web/agent/cntxt-agent.js"), "utf8");
  assert.match(bundle, /initCntxtAgent/);
  assert.match(bundle, /__cntxtAgent/);
});