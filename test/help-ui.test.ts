import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

test("saving-sessions help has public copy and no off-site dev links", async () => {
  const html = await readFile(resolve("web/help/saving-sessions.html"), "utf8");
  assert.equal(html.includes("\u2014") || html.includes("\u2013"), false);
  const desc = html.match(/name="description" content="([^"]+)"/)?.[1] ?? "";
  assert.ok(desc.length >= 50 && desc.length <= 160, `description length ${desc.length}`);
  assert.match(html, /CNTXT/);
  assert.doesNotMatch(html, /github\.com/);
  assert.doesNotMatch(html, /npm/i);
  assert.doesNotMatch(html, /wrangler/i);
  assert.doesNotMatch(html, />\s*Home\s*</);
  assert.match(html, /class="cntxt-shell"/);
  assert.match(html, /class="cntxt-top"/);
});