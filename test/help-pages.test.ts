import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

const pages = [
  { path: "web/help/live-research.html", canonical: "live-research.html" },
  { path: "web/help/saving-sessions.html", canonical: "saving-sessions.html" },
  { path: "web/help/faq.html", canonical: "faq.html" },
];

for (const page of pages) {
  test(`${page.path} has SEO copy and no em dashes`, async () => {
    const html = await readFile(resolve(page.path), "utf8");
    assert.equal(html.includes("\u2014") || html.includes("\u2013"), false);
    const desc = html.match(/name="description" content="([^"]+)"/)?.[1] ?? "";
    assert.ok(desc.length >= 80 && desc.length <= 160, `description length ${desc.length}`);
    assert.match(html, /class="cntxt-shell"/);
    assert.doesNotMatch(html, /github\.com/);
  });
}

test("record page links to live research help", async () => {
  const html = await readFile(resolve("web/record/index.html"), "utf8");
  assert.match(html, /help\/live-research\.html/);
});

test("landing footer links to live research help", async () => {
  const html = await readFile(resolve("web/landing/index.html"), "utf8");
  assert.match(html, /sessions\/help\/live-research\.html/);
});