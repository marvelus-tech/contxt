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
  assert.match(html, /hero-cycle/);
  assert.match(html, /hero-wordmark/);
  assert.match(html, /hero-cycle\.js/);
  assert.match(html, /team-assemble\.js/);
  assert.match(html, /prefers-reduced-motion: reduce/);
  assert.match(html, /<h1 id="hero-title" class="hero-wordmark">CNTXT<\/h1>/);
  const hero = html.match(/class="hero-shell[\s\S]*?<\/section>/)?.[0] ?? "";
  assert.ok(hero.length > 0, "hero block");
  assert.equal((hero.match(/Start live session/g) ?? []).length, 1);
  assert.doesNotMatch(hero, /Watch the 1992 demo/);
  assert.doesNotMatch(hero, /Previous example/);
  assert.doesNotMatch(hero, /Play examples/);
  assert.doesNotMatch(hero, /Next example/);
  assert.match(hero, /When did the Berlin Wall open\?/);
  assert.match(hero, /9 November 1989/);
  assert.match(hero, /How hot did prices run in 2022\?/);
  assert.match(hero, /8\.0 percent/);
  assert.match(hero, /How fast is light, really\?/);
  assert.match(hero, /299,792,458 m\/s/);
  assert.match(html, /Bureau of Labor Statistics/);
  assert.match(html, /id="about"/);
  assert.match(html, /We see what you mean\./);
  assert.match(html, /id="places"/);
  assert.match(html, /Lectures/);
  assert.match(html, /Meetings/);
  assert.match(html, /Podcasts/);
  assert.match(html, /id="team"/);
  assert.match(html, /assets\/team-talk\.jpg/);
  assert.match(html, /Presentation ready/);
  assert.match(html, /Could the south roof carry a solar array\?/);
  assert.match(html, /Example session/);
  assert.doesNotMatch(html, /not CNTXT customers/);
  assert.match(html, /assets\/berlin\.jpg/);
  assert.match(html, /assets\/monet\.jpg/);
  assert.match(html, /assets\/solar\.jpg/);
  assert.match(html, /href="app\/\?return=\/cntxt\/sessions\/record\/"/);
  assert.match(html, /data-cta-record="app\/\?return=\/cntxt\/sessions\/record\/"/);
  assert.match(html, /sessions\/1992-debate\/">demo/);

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

  const publish = await readFile(resolve("scripts/publish-landing-assets.mjs"), "utf8");
  assert.match(publish, /hero-cycle\.js/);
  assert.match(publish, /team-assemble\.js/);
  assert.match(publish, /anton-latin-400-normal\.woff2/);
});
