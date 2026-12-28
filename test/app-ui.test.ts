import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

const APP_FILES = [
  "web/app/index.html",
  "web/app/sessions.html",
  "web/app/session.html",
  "web/app/knowledge.html",
  "web/app/knowledge-base.html",
  "web/app/privacy.html",
  "web/app/terms.html",
  "web/app/sign-in.js",
  "web/app/sessions.js",
  "web/app/knowledge.js",
  "web/app/knowledge-base.js",
  "web/app/session-view.js",
  "web/app/api-client.js",
  "web/app/api-session.js",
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
  assert.match(sessionsJs, /formatUpdatedAt/);
  assert.match(sessionsJs, /Intl\.DateTimeFormat/);
  assert.doesNotMatch(sessionsJs, /publish-request/);
  assert.doesNotMatch(sessionsJs, /Request public listing/);
  assert.match(sessionsJs, /index\.html\?return=/);
});

test("sign-in honors return and next query params", async () => {
  const signIn = await readApp("web/app/sign-in.js");
  assert.match(signIn, /resolveReturnPath/);
  assert.match(signIn, /params\.get\("return"\)/);
  assert.match(signIn, /params\.get\("next"\)/);
  assert.match(signIn, /googleStartUrl\(apiBase, returnPath\)/);
  assert.match(signIn, /location\.replace\(returnPath\)/);
  assert.match(signIn, /\/cntxt\/sessions\//);
  assert.match(signIn, /return: returnPath/);
});

test("api client uses bearer session storage for cross-site API", async () => {
  const client = await readApp("web/app/api-client.js");
  assert.match(client, /credentials: "omit"/);
  assert.match(client, /createAuthenticatedFetch/);
  assert.match(client, /isCntxtApiRequestUrl/);
  assert.match(client, /authorization.*Bearer/);
  assert.match(client, /bootstrapSessionFromUrl/);
  const session = await readApp("web/app/api-session.js");
  assert.match(session, /cntxt_exchange/);
  assert.match(session, /localStorage/);
  assert.match(session, /globalThis\.__cntxtAuthHandoff/);
});

test("auth gate redirects unauthenticated users via sign-in return", async () => {
  const gate = await readApp("web/auth-gate.js");
  assert.match(gate, /ensureSignedIn/);
  assert.match(gate, /location\.replace\(signIn\.href\)/);
  assert.match(gate, /\/api\/me/);
  assert.match(gate, /await new Promise\(\(\) => \{\}\)/);
  assert.match(gate, /resolveSignInPageUrl/);
});

test("gated surfaces preserve query string in return path", async () => {
  const record = await readApp("web/record/record.js");
  assert.match(record, /location\.pathname\}\$\{location\.search\}/);
  const session = await readApp("web/session/session.js");
  assert.doesNotMatch(session, /ensureSignedIn/);
  assert.match(session, /mountAccountChip/);
  const hub = await readApp("web/sessions/index.html");
  assert.match(hub, /location\.pathname\}\$\{location\.search\}/);
});

test("account chip signs out via API", async () => {
  const chip = await readApp("web/account-chip.js");
  assert.match(chip, /\/auth\/logout/);
  assert.match(chip, /clearStoredSessionToken/);
  assert.match(chip, /\/api\/me/);
  assert.match(chip, /return true/);
});

test("privacy and terms are substantive policies", async () => {
  for (const file of ["web/app/privacy.html", "web/app/terms.html"]) {
    const html = await readApp(file);
    assert.doesNotMatch(html, /Placeholder/i, file);
    assert.match(html, /Cloudflare/, file);
    assert.match(html, /support@cntxt\.app/, file);
  }
  const signIn = await readApp("web/app/index.html");
  assert.match(signIn, /sign-in-legal/);
  assert.match(signIn, /href="privacy\.html">Privacy Policy/);
});

test("sessions hub drops public manifest listing", async () => {
  const hub = await readApp("web/sessions/index.html");
  assert.doesNotMatch(hub, /sessions\.json/);
  assert.doesNotMatch(hub, /Public sessions/);
  assert.match(hub, /auth-gate\.js/);
});

test("sessions hub hides sign-in chrome when account chip mounts", async () => {
  const hub = await readApp("web/sessions/index.html");
  assert.match(hub, /data-hide-when-signed-in/);
  assert.match(hub, /data-show-when-signed-in/);
  assert.match(hub, /My sessions<\/a> to browse or manage/);
  assert.doesNotMatch(hub, /after sign-in/);
  const chip = await readApp("web/account-chip.js");
  assert.match(chip, /data-hide-when-signed-in/);
  assert.match(chip, /data-show-when-signed-in/);
});

test("session player auth paths target cntxt app from baked slug folder", async () => {
  const sessionJs = await readApp("web/session/session.js");
  assert.match(sessionJs, /apiConfigPath: "\.\.\/\.\.\/app\/api-config\.json"/);
  assert.match(sessionJs, /signInPath: "\.\.\/\.\.\/app\/index\.html"/);
  assert.doesNotMatch(sessionJs, /ensureSignedIn/);
  assert.doesNotMatch(sessionJs, /signInPath: "\.\.\/app\/index\.html"/);
});

test("record auth paths target cntxt app from sessions/record", async () => {
  const recordJs = await readApp("web/record/record.js");
  assert.match(recordJs, /signInPath: "\.\.\/\.\.\/app\/index\.html"/);
  assert.doesNotMatch(recordJs, /signInPath: "\.\.\/app\/index\.html"/);
});

test("sessions hub footer sign-in hides when signed in", async () => {
  const hub = await readApp("web/sessions/index.html");
  assert.match(hub, /data-hide-when-signed-in><a href="\.\.\/app\/">Sign in<\/a>/);
});

test("my sessions header uses account chip and hides Sign in when signed in", async () => {
  const html = await readApp("web/app/sessions.html");
  assert.match(html, /id="account-chip"/);
  assert.match(html, /data-hide-when-signed-in><a class="cntxt-link" href="index\.html">Sign in<\/a>/);
  assert.match(html, /mountAccountChip/);
});