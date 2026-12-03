import assert from "node:assert/strict";
import test from "node:test";
import { HtmlPageBuilder } from "../pipeline/stages.js";
import { createMicrophonePipeline } from "../web/mic/browser.js";

test("createMicrophonePipeline uses web: research handle id", () => {
  const { session } = createMicrophonePipeline(async () => new Response("{}", { status: 500 }));
  assert.ok(session.researchHandle.id.startsWith("web:"));
  assert.equal(session.researchHandle.id, "web:wikipedia");
});

test("irrelevant Wikipedia hits do not create empty pages in browser pipeline", async () => {
  let buildCalls = 0;
  const originalBuild = HtmlPageBuilder.prototype.build;
  HtmlPageBuilder.prototype.build = function patchedBuild(...args) {
    buildCalls += 1;
    return originalBuild.apply(this, args);
  };
  try {
    const fetchImpl = async () =>
      new Response(
        JSON.stringify({
          query: {
            search: [
              { title: "Wonder Man", snippet: "A Marvel Comics character." },
              { title: "Wonder Years", snippet: "An American television show." },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    const { session } = createMicrophonePipeline(fetchImpl);
    await session.processSegments(
      [
        { startMs: 0, endMs: 2400, text: "Penguins are an interesting species." },
        {
          startMs: 2400,
          endMs: 5200,
          text: "I wonder where they are located in the wild.",
        },
      ],
      5200,
    );
    const snapshot = session.snapshot();
    assert.equal(snapshot.pages.length, 0);
    assert.equal(buildCalls, 0);
    const miss = snapshot.timeline.find((e) => e.type === "research-no-relevant-hit");
    assert.ok(miss, "expected research-no-relevant-hit timeline event");
  } finally {
    HtmlPageBuilder.prototype.build = originalBuild;
  }
});