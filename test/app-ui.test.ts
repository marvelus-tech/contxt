import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

const APP_FILES = [
  "web/app/index.html",
  "web/app/sessions.html",
  "web/app/session.html",
  "web/app/privacy.html",
  "web/app/terms.html",
  "web/app/sign-in.js",
  "web/app/sessions.js",
  "web/app/session-view.js",
  "web/app/api-client.js",
  "web/app/api-config.json",
];

async function readApp(name: string): Promise<string> {
  return readFile(resolve(name), "utf8");
}

test("app pages have unique SEO, no em dashes, no github links, no Home nav", async () => {
  for (const file of APP_FILES) {
    if (!file.endsWith(".html")) continue;
    const html = await readApp(file);
    assert.equal(html.includes("\u2014") || html.includes("\u2013"), false, file);
    assert.doesNotMatch(html, /github\.com/, file);
    assert.doesNotMatch(html, />\s*Home\s*</, file);
    const desc = html.match(/name="description" content="([^"]+)"/)?.[1] ?? "";
    assert.ok(
      desc.length >= 80 && desc.length <= 160,
      `${file} description length ${desc.length}`,
    );
  }
});

test("app routes reference api-config and insight workspace", async () => {
  const signIn = await readApp("web/app/sign-in.js");
  assert.match(signIn, /loadApiConfig/);
  const sessionView = await readApp("web/app/session-view.js");
  assert.match(sessionView, /createInsightWorkspace/);
  assert.match(sessionView, /\/api\/sessions\//);
  const sessionsJs = await readApp("web/app/sessions.js");
  assert.match(sessionsJs, /publish-request/);
  assert.match(sessionsJs, /Request public listing/);
});