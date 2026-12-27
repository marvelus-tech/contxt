import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

async function readWeb(path: string): Promise<string> {
  return readFile(resolve(path), "utf8");
}

test("faq content exports six text-only rows by default", async () => {
  const mod = await import(pathToFileURL(resolve("web/faq/faq-content.js")).href);
  const { rows } = mod.getFaqContent();
  assert.equal(rows.length, 6);
  assert.equal(rows[2].id, "live-research");
  assert.equal(rows[0].imgSrc, undefined);
  assert.equal(mod.DEFAULT_OPEN_ID, "live-research");
});

test("faq accordion omits figure markup without imgSrc", async () => {
  const js = await readWeb("web/faq/faq-accordion.js");
  assert.match(js, /if \(row\.imgSrc\)/);
});

test("faq help page has SEO, shell, and module paths", async () => {
  const html = await readWeb("web/help/faq.html");
  assert.equal(html.includes("\u2014") || html.includes("\u2013"), false);
  const desc = html.match(/name="description" content="([^"]+)"/)?.[1] ?? "";
  assert.ok(desc.length >= 80 && desc.length <= 160, `description length ${desc.length}`);
  assert.match(html, /canonical" href="https:\/\/marvelus-tech\.github\.io\/cntxt\/sessions\/help\/faq\.html"/);
  assert.match(html, /href="\.\.\/\.\.\/shared\.css"/);
  assert.match(html, /href="\.\.\/\.\.\/faq\/faq-accordion\.css"/);
  assert.match(html, /src="\.\.\/\.\.\/faq\/faq-mount\.js"/);
  assert.match(html, /id="faq-root"/);
  assert.match(html, /data-default-open="explore-without-mic"/);
  assert.doesNotMatch(html, /github\.com/);
});

test("faq folder index redirects to sessions help faq", async () => {
  const html = await readWeb("web/faq/index.html");
  assert.match(html, /url=\.\.\/sessions\/help\/faq\.html/);
  assert.match(html, /rel="icon" href="\.\.\/favicon\.svg"/);
});

test("publish-pages sets sessions hub and pages root env", async () => {
  const pages = await readWeb("scripts/publish-pages.mjs");
  assert.match(pages, /PAGES_SESSIONS_DIR/);
  assert.match(pages, /debate1992\.opus/);
  assert.match(pages, /Never overwrites/);
});

test("publish scripts copy faq bundle and faq.html", async () => {
  const landing = await readWeb("scripts/publish-landing-assets.mjs");
  const record = await readWeb("scripts/publish-record-assets.mjs");
  assert.match(landing, /web\/faq/);
  assert.match(record, /faq\.html/);
  assert.match(record, /web\/faq/);
  assert.match(record, /syncPublishedAuthModules/);
  assert.match(record, /playStubPages/);
  assert.match(record, /deck\.html/);
});

test("sitemap lists faq help url", async () => {
  const xml = await readWeb("web/seo/sitemap-cntxt.xml");
  assert.match(xml, /sessions\/help\/faq\.html/);
  assert.match(xml, /app\/privacy\.html/);
  assert.match(xml, /app\/terms\.html/);
});