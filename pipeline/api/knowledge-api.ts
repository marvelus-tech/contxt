import { jsonResponse } from "./cors.js";
import { newId } from "./ids.js";
import {
  crawlProgress,
  createCrawlState,
  runCrawlBatch,
  type CrawlState,
} from "./knowledge-crawl.js";
import { KNOWLEDGE_LIMITS } from "./knowledge-limits.js";
import { extractPdfText, validateClientPdfPages } from "./knowledge-pdf.js";
import {
  chunkText,
  contentTokens,
  ftsMatchQuery,
  mergeKnowledgeAndPublicFacts,
  pdfTopicTitle,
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
  content_generation: number;
  crawl_generation: number;
  crawl_lock: string | null;
  crawl_lock_until: string | null;
  created_at: string;
  updated_at: string;
}

const SOURCE_COLUMNS = `id, knowledge_base_id, user_id, kind, title, origin_url, filename, status, error, r2_key,
              crawl_json, pages_discovered, pages_included, pages_skipped, pages_failed,
              content_generation, crawl_generation, crawl_lock, crawl_lock_until, created_at, updated_at`;

export interface KnowledgeApiDeps {
  fetchImpl?: typeof fetch;
  resolveHost?: (hostname: string) => Promise<string[]>;
}

function sourceView(row: KnowledgeSourceRow, crawl?: CrawlState | null) {
  const progress = crawl ? crawlProgress(crawl) : null;
  const refreshing = Boolean(crawl?.refreshing) && row.status === "crawling";
  return {
    id: row.id,
    knowledgeBaseId: row.knowledge_base_id,
    kind: row.kind,
    title: row.title,
    originUrl: row.origin_url,
    filename: row.filename,
    status: row.status,
    error: row.error,
    pagesDiscovered: refreshing ? row.pages_discovered : (progress?.discovered ?? row.pages_discovered),
    pagesIncluded: refreshing ? row.pages_included : (progress?.included ?? row.pages_included),
    pagesSkipped: refreshing ? row.pages_skipped : (progress?.skipped ?? row.pages_skipped),
    pagesFailed: refreshing ? row.pages_failed : (progress?.failed ?? row.pages_failed),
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

function changesOf(result: unknown): number {
  if (!result || typeof result !== "object") return 0;
  const meta = (result as { meta?: { changes?: number } }).meta;
  return Number(meta?.changes ?? 0);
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
      `SELECT ${SOURCE_COLUMNS}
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
      `SELECT ${SOURCE_COLUMNS}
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

function sourcePrefix(userId: string, baseId: string, sourceId: string): string {
  return `users/${userId}/knowledge/${baseId}/${sourceId}/`;
}

function pageKey(userId: string, baseId: string, sourceId: string, generation: number, url: string): string {
  return `${sourcePrefix(userId, baseId, sourceId)}g${generation}/${encodeURIComponent(url)}.txt`;
}

async function deletePrefix(env: ApiEnv, prefix: string): Promise<void> {
  if (!env.SNAPSHOTS.list) return;
  let cursor: string | undefined;
  do {
    const page = await env.SNAPSHOTS.list({ prefix, cursor });
    for (const obj of page.objects ?? []) await env.SNAPSHOTS.delete(obj.key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

async function deleteChunkRows(
  env: ApiEnv,
  userId: string,
  sourceId: string,
  generation?: number,
  url?: string,
): Promise<void> {
  const filters = ["source_id = ?", "user_id = ?"];
  const args: unknown[] = [sourceId, userId];
  if (generation != null) {
    filters.push("generation = ?");
    args.push(generation);
  }
  if (url) {
    filters.push("url = ?");
    args.push(url);
  }
  const where = filters.join(" AND ");
  const { results } = await env.DB.prepare(`SELECT id FROM knowledge_chunks WHERE ${where}`)
    .bind(...args)
    .all<{ id: string }>();
  for (const row of results ?? []) {
    await env.DB.prepare("DELETE FROM knowledge_chunks_fts WHERE chunk_id = ?").bind(row.id).run();
  }
  await env.DB.prepare(`DELETE FROM knowledge_chunks WHERE ${where}`).bind(...args).run();
}

async function deleteSourceData(
  env: ApiEnv,
  userId: string,
  source: KnowledgeSourceRow,
): Promise<void> {
  await deleteChunkRows(env, userId, source.id);
  await deletePrefix(env, sourcePrefix(userId, source.knowledge_base_id, source.id));
  if (source.r2_key) await env.SNAPSHOTS.delete(source.r2_key);
  await env.DB.prepare("DELETE FROM knowledge_sources WHERE id = ? AND user_id = ?")
    .bind(source.id, userId)
    .run();
}

async function chunkCount(env: ApiEnv, sourceId: string, generation: number): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM knowledge_chunks WHERE source_id = ? AND generation = ?",
  )
    .bind(sourceId, generation)
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

async function insertChunks(
  env: ApiEnv,
  userId: string,
  baseId: string,
  sourceId: string,
  generation: number,
  chunks: { text: string; url?: string | null; title?: string | null; pageNumber?: number | null }[],
  limit: number,
): Promise<void> {
  let index = await chunkCount(env, sourceId, generation);
  let written = 0;
  for (const chunk of chunks) {
    if (written >= limit) break;
    if (index >= KNOWLEDGE_LIMITS.maxChunksPerSource) break;
    const id = newId("kch");
    await env.DB.prepare(
      `INSERT INTO knowledge_chunks
        (id, source_id, knowledge_base_id, user_id, chunk_index, text, url, title, page_number, generation)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        sourceId,
        baseId,
        userId,
        index,
        chunk.text,
        chunk.url ?? null,
        chunk.title ?? null,
        chunk.pageNumber ?? null,
        generation,
      )
      .run();
    await env.DB.prepare(
      `INSERT INTO knowledge_chunks_fts
        (chunk_id, user_id, knowledge_base_id, source_id, generation, text, title, url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, userId, baseId, sourceId, generation, chunk.text, chunk.title ?? "", chunk.url ?? "")
      .run();
    index += 1;
    written += 1;
  }
}

function fairPageBudget(existing: number, _pagesAlreadyIncluded: number): number {
  const remaining = Math.max(0, KNOWLEDGE_LIMITS.maxChunksPerSource - existing);
  return Math.max(0, Math.min(remaining, KNOWLEDGE_LIMITS.maxChunksPerPage));
}

async function storePageChunks(
  env: ApiEnv,
  userId: string,
  baseId: string,
  sourceId: string,
  generation: number,
  pages: { url: string; title: string; text: string }[],
  pagesAlreadyIncluded: number,
): Promise<void> {
  let included = pagesAlreadyIncluded;
  for (const page of pages) {
    await deleteChunkRows(env, userId, sourceId, generation, page.url);
    const key = pageKey(userId, baseId, sourceId, generation, page.url);
    await env.SNAPSHOTS.put(key, page.text, { httpMetadata: { contentType: "text/plain" } });
    const existing = await chunkCount(env, sourceId, generation);
    const budget = fairPageBudget(existing, included);
    if (budget <= 0) break;
    const pieces = chunkText(page.text, KNOWLEDGE_LIMITS.chunkChars, budget).map((text) => ({
      text,
      url: page.url,
      title: page.title,
    }));
    await insertChunks(env, userId, baseId, sourceId, generation, pieces, budget);
    included += 1;
  }
}

async function loadCandidateChunks(
  env: ApiEnv,
  userId: string,
  owned: string[],
  query: string,
): Promise<KnowledgeChunkRow[]> {
  const placeholders = owned.map(() => "?").join(", ");
  const counted = await env.DB.prepare(
    `SELECT COUNT(*) AS n
     FROM knowledge_chunks c
     JOIN knowledge_sources s ON s.id = c.source_id
     WHERE c.user_id = ? AND c.knowledge_base_id IN (${placeholders})
       AND c.generation = s.content_generation`,
  )
    .bind(userId, ...owned)
    .first<{ n: number }>();
  const total = Number(counted?.n ?? 0);
  // A large site still fits in one account scan. FTS top-N can drop the page that answers a paraphrase.
  if (total > 0 && total <= 8000) {
    const collected: KnowledgeChunkRow[] = [];
    let offset = 0;
    while (offset < total) {
      const { results } = await env.DB.prepare(
        `SELECT c.id, c.source_id, c.knowledge_base_id, c.text, c.url, c.title, c.page_number,
                s.kind AS source_kind, s.title AS source_title, s.filename
         FROM knowledge_chunks c
         JOIN knowledge_sources s ON s.id = c.source_id
         WHERE c.user_id = ? AND c.knowledge_base_id IN (${placeholders})
           AND c.generation = s.content_generation
         LIMIT 400 OFFSET ?`,
      )
        .bind(userId, ...owned, offset)
        .all<KnowledgeChunkRow>();
      const batch = results ?? [];
      collected.push(...batch);
      if (batch.length < 400) break;
      offset += 400;
    }
    return collected;
  }
  const match = ftsMatchQuery(query);
  if (match) {
    try {
      const { results } = await env.DB.prepare(
        `SELECT c.id, c.source_id, c.knowledge_base_id, c.text, c.url, c.title, c.page_number,
                s.kind AS source_kind, s.title AS source_title, s.filename
         FROM knowledge_chunks_fts f
         JOIN knowledge_chunks c ON c.id = f.chunk_id
         JOIN knowledge_sources s ON s.id = c.source_id
         WHERE knowledge_chunks_fts MATCH ?
           AND c.user_id = ? AND c.knowledge_base_id IN (${placeholders})
           AND c.generation = s.content_generation
         ORDER BY rank
         LIMIT 240`,
      )
        .bind(match, userId, ...owned)
        .all<KnowledgeChunkRow>();
      if (results?.length) return results;
    } catch {
      /* fall through to a full scan when FTS is unavailable */
    }
  }
  const collected: KnowledgeChunkRow[] = [];
  let offset = 0;
  while (offset < 20_000) {
    const { results } = await env.DB.prepare(
      `SELECT c.id, c.source_id, c.knowledge_base_id, c.text, c.url, c.title, c.page_number,
              s.kind AS source_kind, s.title AS source_title, s.filename
       FROM knowledge_chunks c
       JOIN knowledge_sources s ON s.id = c.source_id
       WHERE c.user_id = ? AND c.knowledge_base_id IN (${placeholders})
         AND c.generation = s.content_generation
       LIMIT 200 OFFSET ?`,
    )
      .bind(userId, ...owned, offset)
      .all<KnowledgeChunkRow>();
    const batch = results ?? [];
    collected.push(...batch);
    if (batch.length < 200) break;
    offset += 200;
  }
  return collected;
}

export async function retrieveUserKnowledge(
  env: ApiEnv,
  userId: string,
  query: string,
  knowledgeBaseIds: string[],
  focus = query,
): Promise<Fact[]> {
  const ids = [...new Set(knowledgeBaseIds.map((id) => id.trim()).filter(Boolean))].slice(0, 12);
  if (!ids.length) return [];
  const owned: string[] = [];
  for (const id of ids) {
    const base = await getBase(env.DB, userId, id);
    if (base) owned.push(base.id);
  }
  if (!owned.length) return [];
  const chunks = await loadCandidateChunks(env, userId, owned, query);
  return retrieveKnowledgeFacts(query, chunks, undefined, focus);
}

export async function researchWithKnowledge(
  env: ApiEnv,
  user: UserRow,
  text: string,
  topicTitle: string,
  knowledgeBaseIds: string[],
  publicResearch: () => Promise<Fact[]>,
  context = "",
): Promise<Fact[]> {
  const followUp =
    contentTokens(text).length < 4 || /^(?:that|this|it|they|those|these)\b/i.test(text.trim());
  let knowledge: Fact[] = [];
  try {
    if (followUp && context) {
      knowledge = await retrieveUserKnowledge(
        env,
        user.id,
        `${text} ${context}`.trim(),
        knowledgeBaseIds,
        text.trim(),
      );
    }
    if (!knowledge.length) {
      knowledge = await retrieveUserKnowledge(env, user.id, text.trim(), knowledgeBaseIds);
    }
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

export async function enabledKnowledgeBaseIds(env: ApiEnv, userId: string): Promise<string[]> {
  const bases = await listBases(env.DB, userId);
  const disabled = new Set(await readSessionPrefs(env, userId));
  return bases.map((base) => base.id).filter((id) => !disabled.has(id));
}

async function readSessionPrefs(env: ApiEnv, userId: string): Promise<string[]> {
  try {
    const row = await env.DB.prepare(
      "SELECT disabled_ids FROM knowledge_session_prefs WHERE user_id = ?",
    )
      .bind(userId)
      .first<{ disabled_ids: string }>();
    const parsed = row?.disabled_ids ? JSON.parse(row.disabled_ids) : [];
    return Array.isArray(parsed) ? parsed.map((id) => String(id)) : [];
  } catch {
    return [];
  }
}

async function claimCrawlLock(env: ApiEnv, sourceId: string, userId: string, token: string): Promise<boolean> {
  const result = await env.DB.prepare(
    `UPDATE knowledge_sources
     SET crawl_lock = ?, crawl_lock_until = datetime('now', ?)
     WHERE id = ? AND user_id = ? AND status IN ('crawling', 'queued')
       AND (crawl_lock IS NULL OR crawl_lock_until IS NULL OR crawl_lock_until < datetime('now'))`,
  )
    .bind(token, `+${KNOWLEDGE_LIMITS.crawlLockSeconds} seconds`, sourceId, userId)
    .run();
  return changesOf(result) > 0;
}

async function releaseCrawlLock(env: ApiEnv, sourceId: string, userId: string, token: string): Promise<void> {
  await env.DB.prepare(
    `UPDATE knowledge_sources SET crawl_lock = NULL, crawl_lock_until = NULL
     WHERE id = ? AND user_id = ? AND crawl_lock = ?`,
  )
    .bind(sourceId, userId, token)
    .run();
}

async function finishCrawl(
  env: ApiEnv,
  userId: string,
  source: KnowledgeSourceRow,
  state: CrawlState,
): Promise<{ status: string; error: string | null }> {
  const progress = crawlProgress(state);
  const generation = state.generation ?? source.crawl_generation ?? 1;
  if (progress.included > 0) {
    const stopped = state.stoppedReason?.trim() || null;
    const previous = source.content_generation ?? 1;
    await env.DB.prepare(
      `UPDATE knowledge_sources SET content_generation = ?, crawl_generation = ? WHERE id = ? AND user_id = ?`,
    )
      .bind(generation, generation, source.id, userId)
      .run();
    if (previous !== generation) {
      await deleteChunkRows(env, userId, source.id, previous);
      await deletePrefix(env, `${sourcePrefix(userId, source.knowledge_base_id, source.id)}g${previous}/`);
    }
    return { status: "ready", error: stopped };
  }
  if (state.refreshing && (source.pages_included ?? 0) > 0) {
    await deleteChunkRows(env, userId, source.id, generation);
    await deletePrefix(env, `${sourcePrefix(userId, source.knowledge_base_id, source.id)}g${generation}/`);
    return {
      status: "ready",
      error: "Refresh did not import new pages. Previous content was kept.",
    };
  }
  return { status: "failed", error: "No pages could be imported from this website." };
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

  if (url.pathname === "/api/knowledge/session" && request.method === "GET") {
    const bases = await listBases(env.DB, user.id);
    const disabled = new Set(await readSessionPrefs(env, user.id));
    return respond({
      knowledgeBaseIds: bases.map((base) => base.id).filter((id) => !disabled.has(id)),
      disabledIds: [...disabled],
    }, 200);
  }

  if (url.pathname === "/api/knowledge/session" && request.method === "PUT") {
    const body = await readJson(request);
    if (!body) return respond({ error: "Invalid JSON body." }, 400);
    const bases = await listBases(env.DB, user.id);
    const owned = new Set(bases.map((base) => base.id));
    const disabled = Array.isArray(body.disabledIds)
      ? body.disabledIds.map((id) => String(id)).filter((id) => owned.has(id))
      : [];
    await env.DB.prepare(
      `INSERT INTO knowledge_session_prefs (user_id, disabled_ids, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET disabled_ids = excluded.disabled_ids, updated_at = datetime('now')`,
    )
      .bind(user.id, JSON.stringify(disabled))
      .run();
    return respond({
      knowledgeBaseIds: bases.map((base) => base.id).filter((id) => !disabled.includes(id)),
      disabledIds: disabled,
    }, 200);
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
    const created = createCrawlState(rawUrl, 1);
    if ("error" in created) return respond({ error: created.error }, 400);
    const sources = await listSources(env.DB, user.id, base.id);
    if (sources.length >= KNOWLEDGE_LIMITS.maxSourcesPerBase) {
      return respond({ error: "This knowledge base already has the maximum number of sources." }, 409);
    }
    const id = newId("ksr");
    const title = new URL(created.seedUrl).hostname.replace(/^www\./, "");
    await env.DB.prepare(
      `INSERT INTO knowledge_sources
        (id, knowledge_base_id, user_id, kind, title, origin_url, status, crawl_json, content_generation, crawl_generation)
       VALUES (?, ?, ?, 'website', ?, ?, 'crawling', ?, 1, 1)`,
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
    let clientPages: unknown = null;
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) return respond({ error: "Choose a PDF file to upload." }, 400);
      filename = file.name || filename;
      bytes = new Uint8Array(await file.arrayBuffer());
      const pagesField = form.get("pages");
      if (typeof pagesField === "string" && pagesField.trim()) {
        try {
          clientPages = JSON.parse(pagesField);
        } catch {
          clientPages = null;
        }
      }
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
    const clientExtract = clientPages ? validateClientPdfPages(clientPages) : null;
    const extracted = clientExtract?.pages.length ? clientExtract : await extractPdfText(bytes);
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
          extracted.error ?? "This PDF has no readable text. Scanned images and unreadable glyph encodings are not imported.",
          r2Key,
        )
        .run();
      await touchBase(env.DB, base.id);
      const failed = await getSource(env.DB, user.id, base.id, id);
      return respond({ source: failed ? sourceView(failed) : { id, status: "failed" } }, 201);
    }
    await env.DB.prepare(
      `INSERT INTO knowledge_sources
        (id, knowledge_base_id, user_id, kind, title, filename, status, r2_key, pages_discovered, pages_included, content_generation, crawl_generation)
       VALUES (?, ?, ?, 'pdf', ?, ?, 'ready', ?, ?, ?, 1, 1)`,
    )
      .bind(id, base.id, user.id, filename, filename, r2Key, extracted.pageCount, extracted.pages.length)
      .run();
    const chunkRows = extracted.pages.flatMap((page) =>
      chunkText(page.text, KNOWLEDGE_LIMITS.chunkChars, 12).map((text) => ({
        text,
        title: pdfTopicTitle(page.text, page.pageNumber),
        pageNumber: page.pageNumber,
      })),
    );
    await insertChunks(env, user.id, base.id, id, 1, chunkRows, KNOWLEDGE_LIMITS.maxChunksPerSource);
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
    const nextGen = Math.max(source.content_generation ?? 1, source.crawl_generation ?? 1) + 1;
    const created = createCrawlState(source.origin_url, nextGen);
    if ("error" in created) return respond({ error: created.error }, 400);
    created.refreshing = true;
    await env.DB.prepare(
      `UPDATE knowledge_sources
       SET status = 'crawling', error = NULL, crawl_json = ?, crawl_generation = ?,
           crawl_lock = NULL, crawl_lock_until = NULL, updated_at = datetime('now')
       WHERE id = ? AND user_id = ?`,
    )
      .bind(JSON.stringify(created), nextGen, source.id, user.id)
      .run();
    const row = await getSource(env.DB, user.id, base.id, source.id);
    return respond({ source: row ? sourceView(row, created) : { id: source.id } }, 200);
  }

  if (action === "crawl-step" && request.method === "POST") {
    if (source.kind !== "website") {
      return respond({ error: "Only website sources can be crawled." }, 400);
    }
    if (source.status === "ready" || source.status === "failed") {
      return respond({ source: sourceView(source, parseCrawl(source)), done: true }, 200);
    }
    const token = newId("clk");
    const claimed = await claimCrawlLock(env, source.id, user.id, token);
    if (!claimed) {
      const current = await getSource(env.DB, user.id, base.id, source.id);
      return respond({
        source: current ? sourceView(current, parseCrawl(current)) : sourceView(source, parseCrawl(source)),
        done: current?.status !== "crawling",
        busy: true,
      }, 200);
    }
    const locked = await getSource(env.DB, user.id, base.id, source.id);
    const state = parseCrawl(locked ?? source) ?? (source.origin_url ? createCrawlState(source.origin_url) : null);
    if (!state || "error" in state) {
      await releaseCrawlLock(env, source.id, user.id, token);
      return respond({ error: "This website import cannot continue." }, 400);
    }
    try {
      const generation = state.generation ?? locked?.crawl_generation ?? 1;
      const already = state.included.length;
      const step = await runCrawlBatch(state, {
        fetchImpl,
        resolveHost,
        tavilyApiKey: env.TAVILY_API_KEY,
      });
      await storePageChunks(env, user.id, base.id, source.id, generation, step.pages, already);
      const progress = crawlProgress(step.state);
      let status = "crawling";
      let error: string | null = null;
      if (step.done) {
        const finished = await finishCrawl(env, user.id, locked ?? source, step.state);
        status = finished.status;
        error = finished.error;
      }
      await env.DB.prepare(
        `UPDATE knowledge_sources
         SET status = ?, error = ?, crawl_json = ?, pages_discovered = ?, pages_included = ?,
             pages_skipped = ?, pages_failed = ?, crawl_lock = NULL, crawl_lock_until = NULL,
             updated_at = datetime('now')
         WHERE id = ? AND user_id = ?`,
      )
        .bind(
          status,
          error,
          JSON.stringify(step.state),
          step.done && status === "ready" && step.state.refreshing && progress.included === 0
            ? (locked ?? source).pages_discovered
            : progress.discovered,
          step.done && status === "ready" && step.state.refreshing && progress.included === 0
            ? (locked ?? source).pages_included
            : progress.included,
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
      await releaseCrawlLock(env, source.id, user.id, token);
      if (state.refreshing && (source.pages_included ?? 0) > 0) {
        await env.DB.prepare(
          `UPDATE knowledge_sources SET status = 'ready', error = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
        )
          .bind("The refresh stopped unexpectedly. Previous content was kept.", source.id, user.id)
          .run();
        return respond({ error: "The refresh stopped unexpectedly. Previous content was kept." }, 502);
      }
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
  await env.DB.prepare("DELETE FROM knowledge_chunks_fts WHERE user_id = ?").bind(userId).run();
  await env.DB.prepare("DELETE FROM knowledge_chunks WHERE user_id = ?").bind(userId).run();
  await env.DB.prepare("DELETE FROM knowledge_sources WHERE user_id = ?").bind(userId).run();
  await env.DB.prepare("DELETE FROM knowledge_bases WHERE user_id = ?").bind(userId).run();
  try {
    await env.DB.prepare("DELETE FROM knowledge_session_prefs WHERE user_id = ?").bind(userId).run();
  } catch {
    /* prefs table may be absent on older databases */
  }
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
