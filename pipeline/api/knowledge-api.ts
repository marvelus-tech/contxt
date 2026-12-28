import { jsonResponse } from "./cors.js";
import { newId } from "./ids.js";
import {
  crawlProgress,
  createCrawlState,
  runCrawlBatch,
  type CrawlState,
} from "./knowledge-crawl.js";
import { KNOWLEDGE_LIMITS } from "./knowledge-limits.js";
import { extractPdfText } from "./knowledge-pdf.js";
import {
  chunkText,
  mergeKnowledgeAndPublicFacts,
  retrieveKnowledgeFacts,
  type KnowledgeChunkRow,
} from "./knowledge-retrieve.js";
import { resolveHostViaDoh } from "./knowledge-ssrf.js";
import type { ApiEnv, UserRow } from "./types.js";
import type { Fact } from "../types.js";

type Respond = (body: unknown, status: number, extra?: HeadersInit) => Response;

interface KnowledgeBaseRow {
  id: string;
  user_id: string;
  name: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface KnowledgeSourceRow {
  id: string;
  knowledge_base_id: string;
  user_id: string;
  kind: "website" | "pdf";
  title: string;
  origin_url: string | null;
  filename: string | null;
  status: string;
  error: string | null;
  r2_key: string | null;
  crawl_json: string | null;
  pages_discovered: number;
  pages_included: number;
  pages_skipped: number;
  pages_failed: number;
  created_at: string;
  updated_at: string;
}

export interface KnowledgeApiDeps {
  fetchImpl?: typeof fetch;
  resolveHost?: (hostname: string) => Promise<string[]>;
}

function sourceView(row: KnowledgeSourceRow, crawl?: CrawlState | null) {
  const progress = crawl ? crawlProgress(crawl) : null;
  return {
    id: row.id,
    knowledgeBaseId: row.knowledge_base_id,
    kind: row.kind,
    title: row.title,
    originUrl: row.origin_url,
    filename: row.filename,
    status: row.status,
    error: row.error,
    pagesDiscovered: progress?.discovered ?? row.pages_discovered,
    pagesIncluded: progress?.included ?? row.pages_included,
    pagesSkipped: progress?.skipped ?? row.pages_skipped,
    pagesFailed: progress?.failed ?? row.pages_failed,
    includedLinks: progress?.includedLinks ?? [],
    skippedLinks: progress?.skippedLinks ?? [],
    failedLinks: progress?.failedLinks ?? [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function parseCrawl(row: KnowledgeSourceRow): CrawlState | null {
  if (!row.crawl_json) return null;
  try {
    return JSON.parse(row.crawl_json) as CrawlState;
  } catch {
    return null;
  }
}

async function listBases(db: ApiEnv["DB"], userId: string): Promise<KnowledgeBaseRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, user_id, name, created_at, updated_at, deleted_at
       FROM knowledge_bases WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC`,
    )
    .bind(userId)
    .all<KnowledgeBaseRow>();
  return results ?? [];
}

async function getBase(
  db: ApiEnv["DB"],
  userId: string,
  id: string,
): Promise<KnowledgeBaseRow | null> {
  return db
    .prepare(
      `SELECT id, user_id, name, created_at, updated_at, deleted_at
       FROM knowledge_bases WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    )
    .bind(id, userId)
    .first<KnowledgeBaseRow>();
}

async function listSources(
  db: ApiEnv["DB"],
  userId: string,
  baseId: string,
): Promise<KnowledgeSourceRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, knowledge_base_id, user_id, kind, title, origin_url, filename, status, error, r2_key,
              crawl_json, pages_discovered, pages_included, pages_skipped, pages_failed, created_at, updated_at
       FROM knowledge_sources WHERE knowledge_base_id = ? AND user_id = ? ORDER BY created_at DESC`,
    )
    .bind(baseId, userId)
    .all<KnowledgeSourceRow>();
  return results ?? [];
}

async function getSource(
  db: ApiEnv["DB"],
  userId: string,
  baseId: string,
  sourceId: string,
): Promise<KnowledgeSourceRow | null> {
  return db
    .prepare(
      `SELECT id, knowledge_base_id, user_id, kind, title, origin_url, filename, status, error, r2_key,
              crawl_json, pages_discovered, pages_included, pages_skipped, pages_failed, created_at, updated_at
       FROM knowledge_sources WHERE id = ? AND knowledge_base_id = ? AND user_id = ?`,
    )
    .bind(sourceId, baseId, userId)
    .first<KnowledgeSourceRow>();
}

async function touchBase(db: ApiEnv["DB"], baseId: string): Promise<void> {
  await db
    .prepare(`UPDATE knowledge_bases SET updated_at = datetime('now') WHERE id = ?`)
    .bind(baseId)
    .run();
}

async function deleteSourceData(
  env: ApiEnv,
  userId: string,
  source: KnowledgeSourceRow,
): Promise<void> {
  await env.DB.prepare("DELETE FROM knowledge_chunks WHERE source_id = ? AND user_id = ?")
    .bind(source.id, userId)
    .run();
  if (source.r2_key) await env.SNAPSHOTS.delete(source.r2_key);
  await env.DB.prepare("DELETE FROM knowledge_sources WHERE id = ? AND user_id = ?")
    .bind(source.id, userId)
    .run();
}

async function insertChunks(
  env: ApiEnv,
  userId: string,
  baseId: string,
  sourceId: string,
  chunks: { text: string; url?: string | null; title?: string | null; pageNumber?: number | null }[],
): Promise<void> {
  let index = 0;
  for (const chunk of chunks) {
    if (index >= KNOWLEDGE_LIMITS.maxChunksPerSource) break;
    await env.DB.prepare(
      `INSERT INTO knowledge_chunks
        (id, source_id, knowledge_base_id, user_id, chunk_index, text, url, title, page_number)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        newId("kch"),
        sourceId,
        baseId,
        userId,
        index,
        chunk.text,
        chunk.url ?? null,
        chunk.title ?? null,
        chunk.pageNumber ?? null,
      )
      .run();
    index += 1;
  }
}

async function storePageChunks(
  env: ApiEnv,
  userId: string,
  baseId: string,
  sourceId: string,
  pages: { url: string; title: string; text: string }[],
): Promise<void> {
  for (const page of pages) {
    const key = `users/${userId}/knowledge/${baseId}/${sourceId}/${encodeURIComponent(page.url)}.txt`;
    await env.SNAPSHOTS.put(key, page.text, { httpMetadata: { contentType: "text/plain" } });
    const pieces = chunkText(page.text).map((text) => ({
      text,
      url: page.url,
      title: page.title,
    }));
    await insertChunks(env, userId, baseId, sourceId, pieces);
  }
}

export async function retrieveUserKnowledge(
  env: ApiEnv,
  userId: string,
  query: string,
  knowledgeBaseIds: string[],
): Promise<Fact[]> {
  const ids = [...new Set(knowledgeBaseIds.map((id) => id.trim()).filter(Boolean))].slice(0, 12);
  if (!ids.length) return [];
  const owned: string[] = [];
  for (const id of ids) {
    const base = await getBase(env.DB, userId, id);
    if (base) owned.push(base.id);
  }
  if (!owned.length) return [];
  const placeholders = owned.map(() => "?").join(", ");
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.source_id, c.knowledge_base_id, c.text, c.url, c.title, c.page_number,
            s.kind AS source_kind, s.title AS source_title, s.filename
     FROM knowledge_chunks c
     JOIN knowledge_sources s ON s.id = c.source_id
     WHERE c.user_id = ? AND c.knowledge_base_id IN (${placeholders})
     LIMIT 800`,
  )
    .bind(userId, ...owned)
    .all<KnowledgeChunkRow>();
  return retrieveKnowledgeFacts(query, results ?? []);
}

export async function researchWithKnowledge(
  env: ApiEnv,
  user: UserRow,
  text: string,
  topicTitle: string,
  knowledgeBaseIds: string[],
  publicResearch: () => Promise<Fact[]>,
): Promise<Fact[]> {
  const query = `${topicTitle} ${text}`.trim();
  let knowledge: Fact[] = [];
  try {
    knowledge = await retrieveUserKnowledge(env, user.id, query, knowledgeBaseIds);
  } catch (err) {
    console.error(JSON.stringify({ message: "knowledge retrieve error", err: String(err) }));
  }
  const publicFacts = await publicResearch();
  if (!knowledge.length) return publicFacts;
  return mergeKnowledgeAndPublicFacts(knowledge, publicFacts);
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    return (await request.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function handleKnowledgeApi(
  request: Request,
  env: ApiEnv,
  user: UserRow | null,
  respond: Respond,
  deps: KnowledgeApiDeps = {},
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/knowledge")) return null;
  if (!user) return respond({ error: "Sign in required." }, 401);

  const fetchImpl = deps.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const resolveHost = deps.resolveHost ?? ((hostname: string) => resolveHostViaDoh(hostname, fetchImpl));

  if (url.pathname === "/api/knowledge-bases" && request.method === "GET") {
    const bases = await listBases(env.DB, user.id);
    const items = [];
    for (const base of bases) {
      const sources = await listSources(env.DB, user.id, base.id);
      items.push({
        id: base.id,
        name: base.name,
        sourceCount: sources.length,
        readyCount: sources.filter((s) => s.status === "ready").length,
        createdAt: base.created_at,
        updatedAt: base.updated_at,
      });
    }
    return respond({ knowledgeBases: items }, 200);
  }

  if (url.pathname === "/api/knowledge-bases" && request.method === "POST") {
    const body = await readJson(request);
    if (!body) return respond({ error: "Invalid JSON body." }, 400);
    const name = String(body.name ?? "").trim().slice(0, KNOWLEDGE_LIMITS.maxNameLength);
    if (!name) return respond({ error: "Name is required." }, 400);
    const existing = await listBases(env.DB, user.id);
    if (existing.length >= KNOWLEDGE_LIMITS.maxBasesPerUser) {
      return respond({ error: "You already have the maximum number of knowledge bases." }, 409);
    }
    const id = newId("knb");
    await env.DB.prepare(
      "INSERT INTO knowledge_bases (id, user_id, name) VALUES (?, ?, ?)",
    )
      .bind(id, user.id, name)
      .run();
    const row = await getBase(env.DB, user.id, id);
    return respond({
      knowledgeBase: row
        ? { id: row.id, name: row.name, sourceCount: 0, readyCount: 0, createdAt: row.created_at, updatedAt: row.updated_at }
        : { id, name },
    }, 201);
  }

  if (url.pathname === "/api/knowledge/retrieve" && request.method === "POST") {
    const body = await readJson(request);
    if (!body) return respond({ error: "Invalid JSON body." }, 400);
    const text = String(body.text ?? "").trim();
    if (text.length < 3) return respond({ error: "Query text is required." }, 400);
    const ids = Array.isArray(body.knowledgeBaseIds)
      ? body.knowledgeBaseIds.map((id) => String(id))
      : [];
    const facts = await retrieveUserKnowledge(env, user.id, text, ids);
    return respond({ facts }, 200);
  }

  const baseMatch = url.pathname.match(/^\/api\/knowledge-bases\/([^/]+)(?:\/(.*))?$/);
  if (!baseMatch) return respond({ error: "Not found." }, 404);
  const baseId = baseMatch[1]!;
  const rest = baseMatch[2] ?? "";
  const base = await getBase(env.DB, user.id, baseId);
  if (!base) return respond({ error: "Not found." }, 404);

  if (!rest && request.method === "GET") {
    const sources = await listSources(env.DB, user.id, base.id);
    return respond({
      knowledgeBase: {
        id: base.id,
        name: base.name,
        createdAt: base.created_at,
        updatedAt: base.updated_at,
      },
      sources: sources.map((row) => sourceView(row, parseCrawl(row))),
    }, 200);
  }

  if (!rest && request.method === "PATCH") {
    const body = await readJson(request);
    if (!body) return respond({ error: "Invalid JSON body." }, 400);
    const name = String(body.name ?? "").trim().slice(0, KNOWLEDGE_LIMITS.maxNameLength);
    if (!name) return respond({ error: "Name is required." }, 400);
    await env.DB.prepare(
      `UPDATE knowledge_bases SET name = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
    )
      .bind(name, base.id, user.id)
      .run();
    return respond({ knowledgeBase: { id: base.id, name } }, 200);
  }

  if (!rest && request.method === "DELETE") {
    const sources = await listSources(env.DB, user.id, base.id);
    for (const source of sources) await deleteSourceData(env, user.id, source);
    await env.DB.prepare(
      `UPDATE knowledge_bases SET deleted_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
    )
      .bind(base.id, user.id)
      .run();
    return respond({ ok: true }, 200);
  }

  if (rest === "sources/website" && request.method === "POST") {
    const body = await readJson(request);
    if (!body) return respond({ error: "Invalid JSON body." }, 400);
    const rawUrl = String(body.url ?? "").trim();
    const created = createCrawlState(rawUrl);
    if ("error" in created) return respond({ error: created.error }, 400);
    const sources = await listSources(env.DB, user.id, base.id);
    if (sources.length >= KNOWLEDGE_LIMITS.maxSourcesPerBase) {
      return respond({ error: "This knowledge base already has the maximum number of sources." }, 409);
    }
    const id = newId("ksr");
    const title = new URL(created.seedUrl).hostname.replace(/^www\./, "");
    await env.DB.prepare(
      `INSERT INTO knowledge_sources
        (id, knowledge_base_id, user_id, kind, title, origin_url, status, crawl_json)
       VALUES (?, ?, ?, 'website', ?, ?, 'crawling', ?)`,
    )
      .bind(id, base.id, user.id, title, created.seedUrl, JSON.stringify(created))
      .run();
    await touchBase(env.DB, base.id);
    const row = await getSource(env.DB, user.id, base.id, id);
    return respond({ source: row ? sourceView(row, created) : { id } }, 201);
  }

  if (rest === "sources/pdf" && request.method === "POST") {
    const sources = await listSources(env.DB, user.id, base.id);
    if (sources.length >= KNOWLEDGE_LIMITS.maxSourcesPerBase) {
      return respond({ error: "This knowledge base already has the maximum number of sources." }, 409);
    }
    const contentType = request.headers.get("content-type") ?? "";
    let filename = "document.pdf";
    let bytes: Uint8Array;
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) return respond({ error: "Choose a PDF file to upload." }, 400);
      filename = file.name || filename;
      bytes = new Uint8Array(await file.arrayBuffer());
    } else {
      filename = request.headers.get("x-filename")?.trim() || filename;
      bytes = new Uint8Array(await request.arrayBuffer());
    }
    if (!filename.toLowerCase().endsWith(".pdf")) {
      return respond({ error: "Only PDF files can be uploaded." }, 400);
    }
    if (bytes.byteLength > KNOWLEDGE_LIMITS.maxPdfBytes) {
      return respond({ error: "This PDF is larger than the 8 MB limit." }, 413);
    }
    const id = newId("ksr");
    const r2Key = `users/${user.id}/knowledge/${base.id}/${id}/${filename}`;
    await env.SNAPSHOTS.put(r2Key, bytes, { httpMetadata: { contentType: "application/pdf" } });
    const extracted = await extractPdfText(bytes);
    if (extracted.error || !extracted.pages.length) {
      await env.DB.prepare(
        `INSERT INTO knowledge_sources
          (id, knowledge_base_id, user_id, kind, title, filename, status, error, r2_key, pages_failed)
         VALUES (?, ?, ?, 'pdf', ?, ?, 'failed', ?, ?, 1)`,
      )
        .bind(
          id,
          base.id,
          user.id,
          filename,
          filename,
          extracted.error ?? "This PDF has no extractable text. Scanned image PDFs are not supported yet.",
          r2Key,
        )
        .run();
      await touchBase(env.DB, base.id);
      const failed = await getSource(env.DB, user.id, base.id, id);
      return respond({ source: failed ? sourceView(failed) : { id, status: "failed" } }, 201);
    }
    await env.DB.prepare(
      `INSERT INTO knowledge_sources
        (id, knowledge_base_id, user_id, kind, title, filename, status, r2_key, pages_discovered, pages_included)
       VALUES (?, ?, ?, 'pdf', ?, ?, 'ready', ?, ?, ?)`,
    )
      .bind(id, base.id, user.id, filename, filename, r2Key, extracted.pageCount, extracted.pages.length)
      .run();
    const chunkRows = extracted.pages.flatMap((page) =>
      chunkText(page.text).map((text) => ({
        text,
        title: filename,
        pageNumber: page.pageNumber,
      })),
    );
    await insertChunks(env, user.id, base.id, id, chunkRows);
    await touchBase(env.DB, base.id);
    const row = await getSource(env.DB, user.id, base.id, id);
    return respond({ source: row ? sourceView(row) : { id } }, 201);
  }

  const sourceMatch = rest.match(/^sources\/([^/]+)(?:\/(.*))?$/);
  if (!sourceMatch) return respond({ error: "Not found." }, 404);
  const sourceId = sourceMatch[1]!;
  const action = sourceMatch[2] ?? "";
  const source = await getSource(env.DB, user.id, base.id, sourceId);
  if (!source) return respond({ error: "Not found." }, 404);

  if (!action && request.method === "GET") {
    return respond({ source: sourceView(source, parseCrawl(source)) }, 200);
  }

  if (!action && request.method === "DELETE") {
    await deleteSourceData(env, user.id, source);
    await touchBase(env.DB, base.id);
    return respond({ ok: true }, 200);
  }

  if (action === "refresh" && request.method === "POST") {
    if (source.kind !== "website" || !source.origin_url) {
      return respond({ error: "Only website sources can be refreshed." }, 400);
    }
    const created = createCrawlState(source.origin_url);
    if ("error" in created) return respond({ error: created.error }, 400);
    await env.DB.prepare("DELETE FROM knowledge_chunks WHERE source_id = ? AND user_id = ?")
      .bind(source.id, user.id)
      .run();
    await env.DB.prepare(
      `UPDATE knowledge_sources
       SET status = 'crawling', error = NULL, crawl_json = ?, pages_discovered = 0, pages_included = 0,
           pages_skipped = 0, pages_failed = 0, updated_at = datetime('now')
       WHERE id = ? AND user_id = ?`,
    )
      .bind(JSON.stringify(created), source.id, user.id)
      .run();
    const row = await getSource(env.DB, user.id, base.id, source.id);
    return respond({ source: row ? sourceView(row, created) : { id: source.id } }, 200);
  }

  if (action === "crawl-step" && request.method === "POST") {
    if (source.kind !== "website") {
      return respond({ error: "Only website sources can be crawled." }, 400);
    }
    const state = parseCrawl(source) ?? (source.origin_url ? createCrawlState(source.origin_url) : null);
    if (!state || "error" in state) {
      return respond({ error: "This website import cannot continue." }, 400);
    }
    try {
      const step = await runCrawlBatch(state, { fetchImpl, resolveHost });
      await storePageChunks(env, user.id, base.id, source.id, step.pages);
      const progress = crawlProgress(step.state);
      const status = step.done ? (progress.included > 0 ? "ready" : "failed") : "crawling";
      const error = step.done && progress.included === 0
        ? "No pages could be imported from this website."
        : null;
      await env.DB.prepare(
        `UPDATE knowledge_sources
         SET status = ?, error = ?, crawl_json = ?, pages_discovered = ?, pages_included = ?,
             pages_skipped = ?, pages_failed = ?, updated_at = datetime('now')
         WHERE id = ? AND user_id = ?`,
      )
        .bind(
          status,
          error,
          JSON.stringify(step.state),
          progress.discovered,
          progress.included,
          progress.skipped,
          progress.failed,
          source.id,
          user.id,
        )
        .run();
      await touchBase(env.DB, base.id);
      const row = await getSource(env.DB, user.id, base.id, source.id);
      return respond({
        source: row ? sourceView(row, step.state) : sourceView(source, step.state),
        done: step.done,
      }, 200);
    } catch (err) {
      console.error(JSON.stringify({ message: "crawl step error", err: String(err) }));
      await env.DB.prepare(
        `UPDATE knowledge_sources SET status = 'failed', error = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
      )
        .bind("The website import stopped unexpectedly.", source.id, user.id)
        .run();
      return respond({ error: "The website import stopped unexpectedly." }, 502);
    }
  }

  return respond({ error: "Not found." }, 404);
}

export async function deleteUserKnowledge(env: ApiEnv, userId: string): Promise<void> {
  const bases = await listBases(env.DB, userId);
  for (const base of bases) {
    const sources = await listSources(env.DB, userId, base.id);
    for (const source of sources) await deleteSourceData(env, userId, source);
  }
  await env.DB.prepare("DELETE FROM knowledge_chunks WHERE user_id = ?").bind(userId).run();
  await env.DB.prepare("DELETE FROM knowledge_sources WHERE user_id = ?").bind(userId).run();
  await env.DB.prepare("DELETE FROM knowledge_bases WHERE user_id = ?").bind(userId).run();
}

export async function exportUserKnowledge(env: ApiEnv, userId: string) {
  const bases = await listBases(env.DB, userId);
  const out = [];
  for (const base of bases) {
    const sources = await listSources(env.DB, userId, base.id);
    out.push({
      id: base.id,
      name: base.name,
      createdAt: base.created_at,
      updatedAt: base.updated_at,
      sources: sources.map((row) => sourceView(row, parseCrawl(row))),
    });
  }
  return out;
}

export { jsonResponse };
