import { matchTokens } from "./claims.js";
import { isCitedFact } from "./stages.js";
import type { Claim, Fact, Researcher, Topic } from "./types.js";

export type { ResearcherStatus } from "./types.js";

export interface SearchHit {
  title?: string;
  url: string;
  content?: string;
}

export interface SearchProvider {
  readonly id: string;
  search(query: string, maxResults: number): Promise<SearchHit[]>;
}

const SNIPPET_MAX = 280;
const QUERY_MAX = 400;

/** Tokens that pollute Wikipedia keyword search on live speech (homonyms, hedges). */
export const RESEARCH_QUERY_STOP = new Set([
  "wonder",
  "wondering",
  "interesting",
  "species",
  "really",
  "very",
  "just",
  "maybe",
  "like",
  "think",
  "know",
  "said",
  "located",
  "location",
  "where",
  "they",
  "them",
  "their",
  "there",
]);

export function researchTokensFromText(text: string): string[] {
  return matchTokens(text).filter((token) => !RESEARCH_QUERY_STOP.has(token));
}

export function buildResearchQuery(claim: Claim, topic: Topic): string {
  const claimTokens = researchTokensFromText(claim.text);
  let query = claimTokens.join(" ").trim();
  if (!query) return "";
  const title = topic.title.trim();
  if (title && !claim.text.toLowerCase().includes(title.toLowerCase())) {
    const titleTokens = researchTokensFromText(title);
    if (titleTokens.length) {
      query = `${query} ${titleTokens.join(" ")}`.trim();
    }
  }
  return query.length > QUERY_MAX ? `${query.slice(0, QUERY_MAX - 1)}…` : query;
}

function normalizeHaystack(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Score whether a search hit matches spoken subject tokens (not homonyms like Wonder). */
export function scoreHitRelevance(hit: SearchHit, claimText: string): number {
  const anchors = researchTokensFromText(claimText);
  if (anchors.length === 0) return 0;
  const title = (hit.title ?? "").toLowerCase();
  const hay = normalizeHaystack(`${hit.title ?? ""} ${hit.content ?? ""}`);
  if (title.includes("wonder") && !anchors.includes("wonder")) return 0;
  const hits = anchors.filter((token) => hay.includes(token));
  return hits.length / anchors.length;
}

export function filterRelevantHits(
  hits: SearchHit[],
  claimText: string,
  minScore = 0.2,
): SearchHit[] {
  return hits.filter((hit) => scoreHitRelevance(hit, claimText) >= minScore);
}

function factTextFromHit(hit: SearchHit): string {
  const content = (hit.content ?? "").trim();
  const title = (hit.title ?? "").trim();
  if (content && title && !content.toLowerCase().startsWith(title.toLowerCase())) {
    const combined = `${title}. ${content}`;
    return combined.length > SNIPPET_MAX
      ? `${combined.slice(0, SNIPPET_MAX - 1)}…`
      : combined;
  }
  const primary = content || title || hit.url;
  return primary.length > SNIPPET_MAX
    ? `${primary.slice(0, SNIPPET_MAX - 1)}…`
    : primary;
}

export function hitsToFacts(hits: SearchHit[], maxFacts: number): Fact[] {
  const seen = new Set<string>();
  const facts: Fact[] = [];
  for (const hit of hits) {
    if (!hit.url || seen.has(hit.url)) continue;
    seen.add(hit.url);
    const text = factTextFromHit(hit);
    if (!text) continue;
    facts.push({ text, sourceUrl: hit.url });
    if (facts.length >= maxFacts) break;
  }
  return facts;
}

export class TavilySearchProvider implements SearchProvider {
  readonly id = "tavily";

  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async search(query: string, maxResults: number): Promise<SearchHit[]> {
    const response = await this.fetchImpl("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: this.apiKey,
        query,
        max_results: Math.min(maxResults, 10),
        include_answer: false,
        search_depth: "basic",
      }),
    });
    if (!response.ok) {
      throw new Error(`Tavily search failed: HTTP ${response.status}`);
    }
    const body = (await response.json()) as {
      results?: Array<{ title?: string; url?: string; content?: string }>;
    };
    return (body.results ?? [])
      .filter((row) => row.url)
      .map((row) => ({
        title: row.title,
        url: row.url!,
        content: row.content,
      }));
  }
}

type CacheStore = Record<string, Fact[]>;

function readEnv(name: string): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.[name];
}

async function loadCache(path: string | undefined): Promise<CacheStore> {
  if (!path) return {};
  try {
    const { readFile } = await import("node:fs/promises");
    return JSON.parse(await readFile(path, "utf8")) as CacheStore;
  } catch {
    return {};
  }
}

async function saveCache(path: string | undefined, cache: CacheStore): Promise<void> {
  if (!path) return;
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path, `${JSON.stringify(cache, null, 2)}\n`);
}

export interface WebResearcherOptions {
  provider: SearchProvider;
  cachePath?: string;
  maxFacts?: number;
  stats?: { requests: number; cacheHits: number };
}

export class WebResearcher implements Researcher {
  readonly id: string;
  private cache: CacheStore = {};
  private cacheLoaded = false;
  private dirty = false;

  constructor(private readonly options: WebResearcherOptions) {
    this.id = `web:${options.provider.id}`;
  }

  private async ensureCache(): Promise<void> {
    if (this.cacheLoaded) return;
    this.cache = await loadCache(this.options.cachePath);
    this.cacheLoaded = true;
  }

  private recordRequest(): void {
    if (this.options.stats) this.options.stats.requests += 1;
  }

  private recordCacheHit(): void {
    if (this.options.stats) this.options.stats.cacheHits += 1;
  }

  async research(claim: Claim, topic: Topic): Promise<Fact[]> {
    await this.ensureCache();
    const key = claim.normalized;
    if (key in this.cache) {
      this.recordCacheHit();
      return this.cache[key] ?? [];
    }
    this.recordRequest();
    const maxFacts = this.options.maxFacts ?? 5;
    const query = buildResearchQuery(claim, topic);
    let facts: Fact[] = [];
    if (!query.trim()) {
      this.cache[key] = [];
      this.dirty = true;
      await saveCache(this.options.cachePath, this.cache);
      return [];
    }
    try {
      const hits = await this.options.provider.search(query, maxFacts * 2);
      const relevant = filterRelevantHits(hits, claim.text);
      facts = hitsToFacts(relevant, maxFacts).filter(isCitedFact);
    } catch {
      facts = [];
    }
    this.cache[key] = facts;
    this.dirty = true;
    await saveCache(this.options.cachePath, this.cache);
    return facts;
  }

  async flushCache(): Promise<void> {
    if (this.dirty && this.options.cachePath) {
      await saveCache(this.options.cachePath, this.cache);
    }
  }
}

export async function createLegacyWebResearcher(options: {
  fixturePath: string;
  cachePath?: string;
  apiKey?: string;
  maxFacts?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ researcher: Researcher; flush?: () => Promise<void> }> {
  const apiKey = options.apiKey ?? readEnv("TAVILY_API_KEY") ?? "";
  const provider = new TavilySearchProvider(apiKey, options.fetchImpl ?? fetch);
  const web = new WebResearcher({
    provider,
    cachePath: options.cachePath,
    maxFacts: options.maxFacts,
  });
  return { researcher: web, flush: () => web.flushCache() };
}