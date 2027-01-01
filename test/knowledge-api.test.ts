import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import test from "node:test";
import { handleKnowledgeApi } from "../pipeline/api/knowledge-api.js";
import { buildSimplePdf } from "../pipeline/api/knowledge-pdf.js";
import type { ApiEnv, UserRow } from "../pipeline/api/types.js";

function wrapDb(db: DatabaseSync): ApiEnv["DB"] {
  return {
    prepare(query: string) {
      return {
        bind(...args: unknown[]) {
          const stmt = db.prepare(query);
          return {
            async run() {
              const info = stmt.run(...(args as never[]));
              return { meta: { changes: Number(info.changes ?? 0) } };
            },
            async first<T>() {
              return (stmt.get(...(args as never[])) as T | undefined) ?? null;
            },
            async all<T>() {
              return { results: stmt.all(...(args as never[])) as T[] };
            },
          };
        },
      };
    },
  };
}

async function makeEnv(): Promise<ApiEnv> {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of [
    "workers/api/migrations/0001_init.sql",
    "workers/api/migrations/0002_share_token.sql",
    "workers/api/migrations/0003_auth_exchange_codes.sql",
    "workers/api/migrations/0004_knowledge_bases.sql",
    "workers/api/migrations/0005_knowledge_search.sql",
  ]) {
    db.exec(await readFile(resolve(file), "utf8"));
  }
  db.prepare("INSERT INTO users (id, email) VALUES (?, ?)").run("usr_a", "a@example.com");
  db.prepare("INSERT INTO users (id, email) VALUES (?, ?)").run("usr_b", "b@example.com");
  const blobs = new Map<string, Uint8Array | string>();
  return {
    DB: wrapDb(db),
    SNAPSHOTS: {
      async get(key: string) {
        const value = blobs.get(key);
        if (value == null) return null;
        const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
        return {
          async json() {
            return JSON.parse(new TextDecoder().decode(bytes));
          },
          async text() {
            return new TextDecoder().decode(bytes);
          },
          async arrayBuffer() {
            const copy = new Uint8Array(bytes.byteLength);
            copy.set(bytes);
            return copy.buffer;
          },
        };
      },
      async put(key: string, value: string | ArrayBuffer | Uint8Array) {
        blobs.set(key, typeof value === "string" ? value : value instanceof Uint8Array ? value : new Uint8Array(value));
      },
      async delete(key: string) {
        blobs.delete(key);
      },
      async list(opts?: { prefix?: string }) {
        const prefix = opts?.prefix ?? "";
        return {
          objects: [...blobs.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })),
        };
      },
    },
    _blobs: blobs,
  } as ApiEnv & { _blobs: Map<string, Uint8Array | string> };
}

const userA: UserRow = { id: "usr_a", email: "a@example.com", google_sub: null, created_at: "" };
const userB: UserRow = { id: "usr_b", email: "b@example.com", google_sub: null, created_at: "" };

function respond(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function call(
  env: ApiEnv,
  user: UserRow | null,
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; body: any }> {
  const request = new Request(`https://api.example${path}`, init);
  const response = await handleKnowledgeApi(request, env, user, respond);
  assert.ok(response, path);
  return { status: response!.status, body: await response!.json() };
}

test("knowledge endpoints require sign-in and isolate accounts", async () => {
  const env = await makeEnv();
  const denied = await call(env, null, "/api/knowledge-bases");
  assert.equal(denied.status, 401);

  const created = await call(env, userA, "/api/knowledge-bases", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Client site" }),
  });
  assert.equal(created.status, 201);
  const id = created.body.knowledgeBase.id as string;

  const listedB = await call(env, userB, "/api/knowledge-bases");
  assert.equal(listedB.body.knowledgeBases.length, 0);

  const stolen = await call(env, userB, `/api/knowledge-bases/${id}`);
  assert.equal(stolen.status, 404);

  const renamed = await call(env, userB, `/api/knowledge-bases/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Hijack" }),
  });
  assert.equal(renamed.status, 404);
});

test("PDF upload stores extractable text and reports empty PDFs", async () => {
  const env = await makeEnv();
  const created = await call(env, userA, "/api/knowledge-bases", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Docs" }),
  });
  const id = created.body.knowledgeBase.id as string;
  const pdf = buildSimplePdf(["Northwind commissioning notes for civic solar canopies."]);
  const form = new FormData();
  const pdfCopy = new Uint8Array(pdf.byteLength);
  pdfCopy.set(pdf);
  form.set("file", new File([pdfCopy], "notes.pdf", { type: "application/pdf" }));
  const uploaded = await call(env, userA, `/api/knowledge-bases/${id}/sources/pdf`, {
    method: "POST",
    body: form,
  });
  assert.equal(uploaded.status, 201);
  assert.equal(uploaded.body.source.status, "ready");
  assert.equal(uploaded.body.source.pagesIncluded, 1);

  const empty = new FormData();
  empty.set(
    "file",
    new File([new TextEncoder().encode("%PDF-1.4\n%%EOF\n")], "scan.pdf", { type: "application/pdf" }),
  );
  const failed = await call(env, userA, `/api/knowledge-bases/${id}/sources/pdf`, {
    method: "POST",
    body: empty,
  });
  assert.equal(failed.body.source.status, "failed");
  assert.match(failed.body.source.error, /no readable text|could not be read/i);

  const browserForm = new FormData();
  browserForm.set(
    "file",
    new File([new TextEncoder().encode("%PDF-1.4\n%%EOF\n")], "browser.pdf", { type: "application/pdf" }),
  );
  browserForm.set(
    "pages",
    JSON.stringify([{ pageNumber: 1, text: "Northwind commissioning notes for civic solar canopies." }]),
  );
  const browserUpload = await call(env, userA, `/api/knowledge-bases/${id}/sources/pdf`, {
    method: "POST",
    body: browserForm,
  });
  assert.equal(browserUpload.body.source.status, "ready");
  assert.equal(browserUpload.body.source.pagesIncluded, 1);

  const retrieve = await call(env, userA, "/api/knowledge/retrieve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "civic solar canopies", knowledgeBaseIds: [id] }),
  });
  assert.ok(retrieve.body.facts.length >= 1);
  assert.match(retrieve.body.facts[0].citationLabel, /notes\.pdf, page 1/);

  const other = await call(env, userB, "/api/knowledge/retrieve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "civic solar canopies", knowledgeBaseIds: [id] }),
  });
  assert.equal(other.body.facts.length, 0);
});

test("website import crawl-step stays on the owner account", async () => {
  const env = await makeEnv();
  const created = await call(env, userA, "/api/knowledge-bases", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Site" }),
  });
  const id = created.body.knowledgeBase.id as string;
  const started = await handleKnowledgeApi(
    new Request(`https://api.example/api/knowledge-bases/${id}/sources/website`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "https://client.example/" }),
    }),
    env,
    userA,
    respond,
    {
      resolveHost: async () => ["93.184.216.34"],
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith("/robots.txt")) {
          return new Response("User-agent: *\nDisallow:\n", { status: 200, headers: { "content-type": "text/plain" } });
        }
        if (url.endsWith("/sitemap.xml")) {
          return new Response("<urlset></urlset>", { status: 404 });
        }
        return new Response(
          "<html><head><title>Northwind</title></head><body><main><p>Northwind Studio designs solar canopies for civic buildings and publishes notes.</p></main></body></html>",
          { status: 200, headers: { "content-type": "text/html" } },
        );
      },
    },
  );
  assert.equal(started?.status, 201);
  const source = (await started!.json()) as { source: { id: string } };
  const stolenStep = await handleKnowledgeApi(
    new Request(
      `https://api.example/api/knowledge-bases/${id}/sources/${source.source.id}/crawl-step`,
      { method: "POST", body: "{}" },
    ),
    env,
    userB,
    respond,
  );
  assert.equal(stolenStep?.status, 404);

  const step = await handleKnowledgeApi(
    new Request(
      `https://api.example/api/knowledge-bases/${id}/sources/${source.source.id}/crawl-step`,
      { method: "POST", body: "{}" },
    ),
    env,
    userA,
    respond,
    {
      resolveHost: async () => ["93.184.216.34"],
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith("/robots.txt")) {
          return new Response("User-agent: *\nDisallow:\n", { status: 200, headers: { "content-type": "text/plain" } });
        }
        if (url.endsWith("/sitemap.xml")) {
          return new Response("missing", { status: 404 });
        }
        return new Response(
          "<html><head><title>Northwind</title></head><body><main><p>Northwind Studio designs solar canopies for civic buildings and publishes notes.</p></main></body></html>",
          { status: 200, headers: { "content-type": "text/html" } },
        );
      },
    },
  );
  const body = (await step!.json()) as { source: { pagesIncluded: number; includedLinks: { url: string }[] } };
  assert.ok(body.source.pagesIncluded >= 1);
  assert.ok(body.source.includedLinks[0]?.url.includes("client.example"));
});

test("deleting a website source removes stored page text", async () => {
  const env = await makeEnv() as ApiEnv & { _blobs: Map<string, unknown> };
  const created = await call(env, userA, "/api/knowledge-bases", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Site" }),
  });
  const id = created.body.knowledgeBase.id as string;
  const started = await handleKnowledgeApi(
    new Request(`https://api.example/api/knowledge-bases/${id}/sources/website`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "https://client.example/" }),
    }),
    env,
    userA,
    respond,
  );
  const source = (await started!.json()) as { source: { id: string } };
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nDisallow:\n", { status: 200 });
    if (url.endsWith("/sitemap.xml")) return new Response("missing", { status: 404 });
    return new Response(
      "<html><head><title>Northwind</title></head><body><main><p>Northwind Studio designs solar canopies for civic buildings and publishes notes.</p></main></body></html>",
      { status: 200, headers: { "content-type": "text/html" } },
    );
  };
  await handleKnowledgeApi(
    new Request(`https://api.example/api/knowledge-bases/${id}/sources/${source.source.id}/crawl-step`, {
      method: "POST",
      body: "{}",
    }),
    env,
    userA,
    respond,
    { resolveHost: async () => ["93.184.216.34"], fetchImpl },
  );
  assert.ok([...env._blobs.keys()].some((key) => key.includes(source.source.id)));
  const removed = await call(
    env,
    userA,
    `/api/knowledge-bases/${id}/sources/${source.source.id}`,
    { method: "DELETE" },
  );
  assert.equal(removed.status, 200);
  assert.equal([...env._blobs.keys()].some((key) => key.includes(source.source.id)), false);
});

test("session knowledge bases default to enabled", async () => {
  const env = await makeEnv();
  const created = await call(env, userA, "/api/knowledge-bases", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Client site" }),
  });
  const session = await call(env, userA, "/api/knowledge/session");
  assert.deepEqual(session.body.knowledgeBaseIds, [created.body.knowledgeBase.id]);
  const saved = await call(env, userA, "/api/knowledge/session", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ disabledIds: [created.body.knowledgeBase.id] }),
  });
  assert.deepEqual(saved.body.knowledgeBaseIds, []);
});
