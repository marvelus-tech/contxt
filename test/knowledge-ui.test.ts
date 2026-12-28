import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

test("knowledge pages stay private, light, and free of em dashes", async () => {
  for (const file of ["web/app/knowledge.html", "web/app/knowledge-base.html"]) {
    const html = await readFile(resolve(file), "utf8");
    assert.equal(html.includes("\u2014") || html.includes("\u2013"), false, file);
    assert.match(html, /Private/);
    assert.match(html, /knowledge/);
  }
  const list = await readFile(resolve("web/app/knowledge.html"), "utf8");
  assert.match(list, /New knowledge base/);
  const detail = await readFile(resolve("web/app/knowledge-base.html"), "utf8");
  assert.match(detail, /Import a website/);
  assert.match(detail, /Upload a PDF/);
  const nav = await readFile(resolve("web/nav.js"), "utf8");
  assert.match(nav, /id: "knowledge"/);
  const record = await readFile(resolve("web/record/index.html"), "utf8");
  assert.match(record, /Knowledge for this session/);
  assert.match(record, /id="record-knowledge" open/);
  assert.equal(record.includes("\u2014") || record.includes("\u2013"), false);
  const recordJs = await readFile(resolve("web/record/record.js"), "utf8");
  assert.match(recordJs, /\/api\/knowledge\/session/);
  const detailJs = await readFile(resolve("web/app/knowledge-base.js"), "utf8");
  assert.match(detailJs, /included links/);
  assert.doesNotMatch(detailJs, /i < 24/);
  assert.doesNotMatch(detailJs, /Skipped/);
  assert.match(detailJs, /pdf-extract\.js/);
  const pdfExtract = await readFile(resolve("web/app/pdf-extract.js"), "utf8");
  assert.match(pdfExtract, /vendor\/pdfjs\/pdf\.worker\.min\.mjs/);
  const listJs = await readFile(resolve("web/app/knowledge.js"), "utf8");
  assert.match(listJs, /parseUtcTimestamp/);
  const insight = await readFile(resolve("web/live/insight-workspace.js"), "utf8");
  assert.match(insight, /citationLabel/);
  const worker = await readFile(resolve("workers/api/src/index.ts"), "utf8");
  assert.match(worker, /handleKnowledgeApi/);
  assert.match(worker, /redactPrivateKnowledgeFromSnapshot/);
  assert.match(worker, /GET, POST, PUT, PATCH, DELETE, OPTIONS/);
});
