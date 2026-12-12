import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

const footPages = [
  "web/landing/index.html",
  "web/sessions/index.html",
  "web/record/index.html",
  "web/help/faq.html",
];

for (const path of footPages) {
  test(`${path} has structured quiet footer and copyright year hook`, async () => {
    const html = await readFile(resolve(path), "utf8");
    assert.match(html, /cntxt-foot__grid/);
    assert.match(html, /data-cntxt-year/);
    assert.match(html, /All rights reserved/);
    assert.match(html, /footer\.js/);
    assert.doesNotMatch(html, /cntxt-foot__note">CNTXT turns speech/);
    assert.doesNotMatch(html, /Present mode is for published sessions/);
  });
}

test("footer.js sets year target", async () => {
  const js = await readFile(resolve("web/footer.js"), "utf8");
  assert.match(js, /data-cntxt-year/);
  assert.match(js, /getFullYear/);
});