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
  assert.match(html, /scroll-padding-top: var\(--cntxt-top-h\)/);
  assert.match(html, /scroll-margin-top: var\(--cntxt-top-h\)/);
  assert.match(html, /calc\(var\(--cntxt-top-h\)/);
  assert.match(html, /landing-top/);
  assert.match(html, /is-revealed/);
  assert.doesNotMatch(html, /translateY\(-110%\)/);
  assert.match(html, /100dvh/);
  assert.match(html, /hero-shell--light/);
  assert.match(html, /hero-preview/);
  assert.doesNotMatch(html, /hero-backdrop/);
  assert.doesNotMatch(html, /data-hero-backdrop/);
  assert.match(html, /hero-floor/);
  assert.match(html, /hero-stage/);
  assert.match(html, /data-hero-spectrum/);
  const floor = html.match(/class="hero-floor[\s\S]*?<\/div>\s*<\/section>/)?.[0] ?? "";
  assert.match(html, /<h1 id="hero-title"/);
  assert.match(floor, /id="product"/);
  assert.match(floor, /data-hero-spectrum/);
  assert.match(html, /hero-hub\.js/);
  const heroCopy = html.match(/class="hero-copy"[\s\S]*?<\/div>/)?.[0] ?? "";
  assert.ok(heroCopy.length > 0, "hero-copy block");
  assert.doesNotMatch(heroCopy, /class="lede"/);
  assert.doesNotMatch(heroCopy, /class="audience"/);
  assert.match(html, /story-intro/);
  assert.match(
    html,
    /Live sessions transcribe your voice, research claims, and assemble cited topic pages and visuals while you talk\./,
  );
  assert.match(html, /For listeners, journalists, and teams who think in speech\./);
  assert.match(html, /We see what you mean\./);
  assert.match(html, /Start live session/);
  assert.match(html, /href="app\/\?return=\/cntxt\/sessions\/record\/"/);
  assert.match(html, /data-cta-record="app\/\?return=\/cntxt\/sessions\/record\/"/);
  assert.match(html, /sessions\/1992-debate\/">Watch the 1992 demo/);

  const mobileNav = html.match(/class="landing-nav-mobile"[\s\S]*?<\/nav>/)?.[0] ?? "";
  assert.ok(mobileNav.length > 0, "mobile nav block");
  assert.match(mobileNav, /href="sessions\/"/);
  assert.doesNotMatch(mobileNav, /Sample deck/);
  assert.doesNotMatch(mobileNav, /How it works/);
  assert.match(mobileNav, /1992-debate/);
  assert.match(mobileNav, /Questions/);
  assert.match(mobileNav, /Record/);

  assert.match(html, /cntxt-foot/);
  assert.match(html, /data-cntxt-year/);
  assert.match(html, /id="faq"/);
  assert.match(html, /id="faq-root"/);
  assert.match(html, /faq\/faq-accordion\.css/);
  assert.match(html, /faq\/faq-mount\.js/);
  assert.match(html, /sessions\/help\/faq\.html">Questions/);
  assert.match(html, /href="app\/privacy\.html">Privacy/);
  assert.match(html, /href="app\/terms\.html">Terms/);

  const shared = await readFile(resolve("web/shared.css"), "utf8");
  assert.match(shared, /\.cntxt-link--cta[\s\S]*background: #161513/);
  assert.match(shared, /\.cntxt-link,[\s\S]*background: #eceae4/);
  assert.match(shared, /border-radius: 10px/);
  assert.match(html, /cntxt-link--cta[\s\S]*Record/);
  const nav = await readFile(resolve("web/nav.js"), "utf8");
  assert.match(nav, /id: "sessions"/);
  assert.match(nav, /id: "mine"/);
  assert.match(nav, /placeRecordCta/);
  assert.match(nav, /markCurrent\(anchor, "record", current\)/);
  assert.match(nav, /Sign in/);
  assert.match(shared, /max-width: 1099px[\s\S]*account-chip__email/);
  assert.match(shared, /max-width: 379px[\s\S]*data-hide-when-signed-in/);
});