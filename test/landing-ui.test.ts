import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

async function readLanding(name: string): Promise<string> {
  return readFile(resolve("web/landing", name), "utf8");
}

test("landing page matches try UX plan: SEO, nav, and CTA", async () => {
  const html = await readLanding("index.html");
  assert.equal(html.includes("\u2014") || html.includes("\u2013"), false);
  const desc = html.match(/name="description" content="([^"]+)"/)?.[1] ?? "";
  assert.ok(desc.length >= 100 && desc.length <= 165, `description length ${desc.length}`);
  assert.match(html, /landing-top/);
  assert.match(html, /is-revealed/);
  assert.match(html, /hero-hub/);
  assert.match(html, /hero-hub__pill/);
  assert.match(html, /Researching/);
  assert.match(html, /Shaping the deck/);
  assert.match(html, /hero-hub\.js/);
  assert.match(html, /Start live session/);
  assert.match(html, /href="sessions\/record\/"/);
  assert.match(html, /sessions\/1992-debate\/">Watch the 1992 demo/);

  const mobileNav = html.match(/class="landing-nav-mobile"[\s\S]*?<\/nav>/)?.[0] ?? "";
  assert.ok(mobileNav.length > 0, "mobile nav block");
  assert.match(mobileNav, /href="sessions\/"/);
  assert.doesNotMatch(mobileNav, /Sample deck/);
  assert.doesNotMatch(mobileNav, /How it works/);
  assert.doesNotMatch(mobileNav, /1992-debate/);

  assert.match(html, /demo\/deck\.html/);
  assert.match(html, /cntxt-foot/);
  assert.match(html, /id="faq"/);
  assert.match(html, /id="faq-root"/);
  assert.match(html, /faq\/faq-accordion\.css/);
  assert.match(html, /faq\/faq-mount\.js/);
  assert.match(html, /sessions\/help\/faq\.html">Questions/);
});