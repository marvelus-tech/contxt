import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

const webRoot = resolve("web");

test("favicon assets exist and HTML pages link them", async () => {
  const svg = await readFile(resolve(webRoot, "favicon.svg"), "utf8");
  assert.match(svg, /<svg[\s\S]*<\/svg>/);
  const ico = await stat(resolve(webRoot, "favicon.ico"));
  assert.ok(ico.size > 200);

  const pages = [
    { file: "landing/index.html", hrefSvg: 'href="favicon.svg"' },
    { file: "sessions/index.html", hrefSvg: 'href="../favicon.svg"' },
    { file: "app/index.html", hrefSvg: 'href="../favicon.svg"' },
    { file: "record/index.html", hrefSvg: 'href="../../favicon.svg"' },
  ];
  for (const { file, hrefSvg } of pages) {
    const html = await readFile(resolve(webRoot, file), "utf8");
    assert.ok(html.includes(hrefSvg), `${file} missing ${hrefSvg}`);
    assert.match(html, /rel="icon" href="[^"]*favicon\.ico"/);
  }
});

test("publish-landing copies favicon and shared tokens to site root", async () => {
  const script = await readFile(resolve("scripts/publish-landing-assets.mjs"), "utf8");
  assert.match(script, /favicon\.svg/);
  assert.match(script, /favicon\.ico/);
  assert.match(script, /shared\.css/);
});