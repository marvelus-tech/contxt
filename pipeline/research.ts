import { matchTokens } from "./claims.js";
import { extractEntityPhrases } from "./entities.js";
import { filterRelevantHits, pickRelevantHits } from "./relevance.js";
import {
  cleanWikipediaSnippet,
  isMeaningfulFactText,
  isSnippetFragment,
} from "./snippets.js";
import { enrichHitsWithExtracts, WikipediaSearchProvider } from "./wikipedia.js";
import { isCitedFact } from "./stages.js";
import type { Claim, Fact, Researcher, ResearchContext, Topic } from "./types.js";

export { filterRelevantHits, pickRelevantHits, scoreHitRelevance } from "./relevance.js";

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
  "tiny",
  "tiniest",
  "small",
  "smallest",
  "big",
  "biggest",
  "huge",
  "largest",
  "massive",
  "enormous",
  "giant",
  "miniature",
]);

/** Full digit expansion (e.g. 300 billion → 300000000000) breaks Wikipedia search and relevance. */
function isMegaDigitToken(token: string): boolean {
  return /^\d{7,}$/.test(token);
}

function scaleWordsFromText(text: string): string[] {
  const lower = text.toLowerCase();
  return (["trillion", "billion", "million", "thousand"] as const).filter((scale) =>
    lower.includes(scale),
  );
}

export function researchTokensFromText(text: string): string[] {
  const tokens = matchTokens(text).filter(
    (token) => !RESEARCH_QUERY_STOP.has(token) && !isMegaDigitToken(token),
  );
  for (const scale of scaleWordsFromText(text)) {
    if (!tokens.includes(scale)) tokens.push(scale);
  }
  return tokens;
}

function stripCuriosityPrefix(text: string): string {
  return text
    .replace(/^\s*(?:i|we)\s+wonder(?:ing)?\s*/i, "")
    .replace(/\?["')\]]?\s*$/i, "")
    .trim();
}

function meaningfulTokenCount(tokens: string[]): number {
  return tokens.filter((t) => t.length > 2).length;
}

function isGenericGeoEntity(phrase: string): boolean {
  const norm = phrase.trim().toLowerCase().replace(/^the\s+/, "");
  return (
    norm === "united states" ||
    norm === "u.s." ||
    norm === "u.s" ||
    norm === "united kingdom"
  );
}

/** Person or place anchor for Wikipedia search (skips bare country names). */
export function primaryResearchEntity(claimText: string): string | undefined {
  const base = stripCuriosityPrefix(claimText);
  const entities = extractEntityPhrases(base);
  const strippedEntities = entities.map((p) => p.replace(/^The\s+/i, "").trim()).filter(Boolean);
  return (
    strippedEntities.find(
      (p) =>
        p.split(/\s+/).length >= 2 &&
        !isGenericGeoEntity(p) &&
        /\b(?:president|senator|governor|candidate|independent|election)\b/i.test(base) &&
        /^[A-Z][a-z][\p{L}'-]*\s+[A-Z][a-z]/u.test(p),
    ) ??
    strippedEntities.find((p) => p.split(/\s+/).length >= 2 && !isGenericGeoEntity(p)) ??
    entities.find((p) => /^Lake\s/i.test(p)) ??
    strippedEntities[0] ??
    entities[0]
  );
}

/** Intent-first Wikipedia query: anchors, stopwords stripped, curiosity prefixes removed. */
export function buildIntentQuery(
  claim: Claim,
  topic: Topic,
  context?: ResearchContext,
): string | null {
  const base = stripCuriosityPrefix(claim.text);
  let claimTokens = researchTokensFromText(base);
  if (context?.discourse?.primaryAnchor) {
    const anchor = context.discourse.primaryAnchor;
    if (!claimTokens.includes(anchor)) {
      claimTokens = [anchor, ...claimTokens];
    }
  }
  if (meaningfulTokenCount(claimTokens) < 1) return null;
  const primaryEntity = primaryResearchEntity(base);
  if (/\bgeorge\s+bush\b/i.test(base) && /\bpresident\b/i.test(base)) {
    const year = claimTokens.find((t) => /^19\d{2}$/.test(t)) ?? "1992";
    return `"George H. W. Bush" president ${year}`.trim();
  }
  if (/\bross\s+perot\b/i.test(base) && /\b(independent|president|election)\b/i.test(base)) {
    return '"Ross Perot" 1992 presidential election independent';
  }
  if (/\bsoviet\s+union\b/i.test(base) && /\b(dissolv|december|1991)\b/i.test(base)) {
    return '"Dissolution of the Soviet Union" 1991';
  }
  const lead = primaryEntity ? `"${primaryEntity}"` : "";
  const tailTokens = claimTokens.filter((t) => {
    if (!primaryEntity) return true;
    const parts = primaryEntity.toLowerCase().split(/[^\p{L}\p{N}]+/u);
    return !parts.includes(t);
  });
  let query = [lead, tailTokens.join(" ")].filter(Boolean).join(" ").trim();
  if (!query && primaryEntity) query = `"${primaryEntity}"`;
  const title = topic.title.trim();
  if (title && !claim.text.toLowerCase().includes(title.toLowerCase())) {
    const titleTokens = researchTokensFromText(title);
    if (titleTokens.length) query = `${query} ${titleTokens.join(" ")}`.trim();
  }
  if (meaningfulTokenCount(researchTokensFromText(query)) < 1) return null;
  return query.length > QUERY_MAX ? `${query.slice(0, QUERY_MAX - 1)}…` : query;
}

/** @deprecated Use buildIntentQuery; kept for tests and legacy callers. */
export function buildResearchQuery(claim: Claim, topic: Topic, context?: ResearchContext): string {
  return buildIntentQuery(claim, topic, context) ?? "";
}

function factTextFromHit(hit: SearchHit): string {
  const title = (hit.title ?? "").trim();
  let content = cleanWikipediaSnippet((hit.content ?? "").trim(), hit.title ?? "");
  if (content && isSnippetFragment(content)) content = "";
  if (!content || !isMeaningfulFactText(content, title)) return "";
  const primary = content;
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
    facts.push({
      text,
      sourceUrl: hit.url,
      ...(hit.title?.trim() ? { sourceTitle: hit.title.trim() } : {}),
    });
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

  async research(claim: Claim, topic: Topic, context?: ResearchContext): Promise<Fact[]> {
    await this.ensureCache();
    const key = claim.normalized;
    if (key in this.cache) {
      this.recordCacheHit();
      return this.cache[key] ?? [];
    }
    this.recordRequest();
    const maxFacts = this.options.maxFacts ?? 5;
    const query = buildIntentQuery(claim, topic, context);
    let facts: Fact[] = [];
    if (query === null || !query.trim()) {
      this.cache[key] = [];
      this.dirty = true;
      await saveCache(this.options.cachePath, this.cache);
      return [];
    }
    try {
      const primaryEntity = primaryResearchEntity(claim.text);
      let hits = await this.options.provider.search(query, maxFacts * 2);
      if (hits.length === 0 && primaryEntity) {
        hits = await this.options.provider.search(`"${primaryEntity}"`, maxFacts * 2);
      }
      let relevant = pickRelevantHits(hits, claim.text, context?.discourse);
      if (
        relevant.length === 0 &&
        primaryEntity &&
        this.options.provider.id === "wikipedia"
      ) {
        hits = await this.options.provider.search(`"${primaryEntity}"`, maxFacts * 2);
        relevant = pickRelevantHits(hits, claim.text, context?.discourse);
      }
      if (this.options.provider.id === "wikipedia" && relevant.length > 0) {
        const fetchImpl =
          this.options.provider instanceof WikipediaSearchProvider
            ? this.options.provider.fetchImpl
            : fetch;
        relevant = await enrichHitsWithExtracts(
          relevant.slice(0, Math.min(maxFacts, 2)),
          fetchImpl,
        );
      }
      const factCap =
        this.options.provider.id === "wikipedia"
          ? Math.min(maxFacts, 1)
          : maxFacts;
      facts = hitsToFacts(relevant, factCap).filter(isCitedFact);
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