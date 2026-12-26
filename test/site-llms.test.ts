import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

test("site llms.txt is distinct from CLI llms.txt and has no em dashes", async () => {
  const site = await readFile(resolve("web/site/llms.txt"), "utf8");
  const cli = await readFile(resolve("llms.txt"), "utf8");
  assert.notEqual(site, cli);
  assert.equal(site.includes("\u2014") || site.includes("\u2013"), false);
  assert.match(site, /general-purpose spoken-context companion/);
  assert.match(site, /does not rank speakers or declare outcomes/);
  assert.match(site, /cntxt_describe/);
  assert.match(site, /\/cntxt\/llms\.txt/);
});

test("publish-landing copies llms.txt and agent bundle", async () => {
  const script = await readFile(resolve("scripts/publish-landing-assets.mjs"), "utf8");
  assert.match(script, /web\/site\/llms\.txt/);
  assert.match(script, /agent\/cntxt-agent\.js/);
});

test("publish-site-extras script wires llms.txt and agent output", async () => {
  const script = await readFile(resolve("scripts/publish-site-extras.mjs"), "utf8");
  assert.match(script, /llms\.txt/);
  assert.match(script, /agent\/cntxt-agent\.js/);
});