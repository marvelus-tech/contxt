import { digitizeNumbers } from "./numbers.js";
import {
  MIN_ARTICLE_MATCH_SCORE,
  claimTokenOverlap,
  scoreArticleForClaim,
  salienceTokensFromClaim,
} from "./article-match.js";
import {
  cleanWikipediaSnippet,
  isMeaningfulFactText,
  pickBestCitationSentence,
} from "./snippets.js";
import type { SearchHit, SearchProvider } from "./research.js";

type FetchLike = typeof fetch;

async function fetchArticleBlurbs(
  titles: string[],
  fetchImpl: FetchLike,
): Promise<Map<string, { description: string; extract: string }>> {
  const unique = [...new Set(titles.map((t) => t.trim()).filter(Boolean))];
  const out = new Map<string, { description: string; extract: string }>();
  if (unique.length === 0) return out;
  const CHUNK = 15;
  for (let i = 0; i < unique.length; i += CHUNK) {
    const chunk = unique.slice(i, i + CHUNK);
    const response = await wikiFetch(
      wikiApiUrl({
        action: "query",
        prop: "description|extracts",
        exintro: "1",
        explaintext: "1",
        redirects: "1",
        titles: chunk.join("|"),
      }),
      fetchImpl,
    );
    if (!response.ok) continue;
    const body = (await response.json()) as {
      query?: {
        pages?: Record<
          string,
          { title?: string; description?: string; extract?: string }
        >;
      };
    };
    for (const page of Object.values(body.query?.pages ?? {})) {
      const title = page?.title?.trim();
      if (!title) continue;
      out.set(title.toLowerCase(), {
        description: page.description?.trim() ?? "",
        extract: page.extract?.trim() ?? "",
      });
    }
  }
  return out;
}

async function searchTitlesForPhrase(
  phrase: string,
  claimText: string,
  fetchImpl: FetchLike,
  limit = 8,
): Promise<string[]> {
  const digitized = digitizeNumbers(claimText);
  const tokens = salienceTokensFromClaim(digitized).slice(0, 6);
  const query = [`"${phrase}"`, ...tokens].filter(Boolean).join(" ").slice(0, 280);
  const response = await wikiFetch(
    wikiApiUrl({
      action: "query",
      list: "search",
      srsearch: query,
      srlimit: String(limit),
      srprop: "snippet",
    }),
    fetchImpl,
  );
  if (!response.ok) return [];
  const body = (await response.json()) as {
    query?: { search?: Array<{ title?: string }> };
  };
  return (body.query?.search ?? []).map((r) => r.title?.trim() ?? "").filter(Boolean);
}

async function pickBestCandidateTitle(
  candidates: string[],
  phrase: string,
  claimText: string,
  fetchImpl: FetchLike,
): Promise<{ title: string; score: number } | null> {
  const blurbs = await fetchArticleBlurbs(candidates, fetchImpl);
  let bestTitle: string | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const title of candidates) {
    const blurb = blurbs.get(title.toLowerCase());
    const body = `${blurb?.description ?? ""} ${blurb?.extract ?? ""}`.trim();
    const score = scoreArticleForClaim(title, body, claimText, phrase);
    if (score > bestScore) {
      bestScore = score;
      bestTitle = title;
    }
  }
  if (!bestTitle || bestScore < MIN_ARTICLE_MATCH_SCORE) return null;
  return { title: bestTitle, score: bestScore };
}

const titleResolveCache = new Map<string, string | null>();
const pageThumbCache = new Map<string, TopicImageResult | null>();

export type TopicImageResult = {
  heroImageUrl?: string;
  heroImageAlt?: string;
  heroImageCredit?: string;
  thumbWidth?: number;
  thumbHeight?: number;
};

/** Resolve spoken subject to a single Wikipedia article title (redirects + disambiguation). */
export async function resolveWikipediaTitle(
  phrase: string,
  claimText: string,
  fetchImpl: FetchLike,
): Promise<string | null> {
  const key = `${phrase.toLowerCase()}::${claimText.toLowerCase().slice(0, 120)}`;
  if (titleResolveCache.has(key)) return titleResolveCache.get(key) ?? null;

  const lookup = await wikiFetch(
    wikiApiUrl({
      action: "query",
      titles: phrase.trim(),
      redirects: "1",
      prop: "pageprops",
      ppprop: "disambiguation",
    }),
    fetchImpl,
  );
  if (!lookup.ok) return null;
  const lookupBody = (await lookup.json()) as {
    query?: {
      redirects?: Array<{ to: string }>;
      pages?: Record<string, { title?: string; missing?: string; pageprops?: { disambiguation?: string } }>;
    };
  };
  const pages = lookupBody.query?.pages ?? {};
  const page = Object.values(pages)[0];
  if (!page?.title || page.missing !== undefined) {
    const fromSearch = await searchTitlesForPhrase(phrase.trim(), claimText, fetchImpl);
    const picked = await pickBestCandidateTitle(fromSearch, phrase.trim(), claimText, fetchImpl);
    titleResolveCache.set(key, picked?.title ?? null);
    return picked?.title ?? null;
  }
  const canonical = page.title.trim();
  if (!page.pageprops?.disambiguation) {
    const blurbs = await fetchArticleBlurbs([canonical], fetchImpl);
    const blurb = blurbs.get(canonical.toLowerCase());
    const body = `${blurb?.description ?? ""} ${blurb?.extract ?? ""}`.trim();
    const score = scoreArticleForClaim(canonical, body, claimText, phrase);
    const overlap = body ? claimTokenOverlap(claimText, body) : 0;
    if (score >= MIN_ARTICLE_MATCH_SCORE && (overlap >= 0.06 || body.length >= 100)) {
      titleResolveCache.set(key, canonical);
      return canonical;
    }
  }

  const linksRes = await wikiFetch(
    wikiApiUrl({
      action: "query",
      titles: canonical,
      prop: "links",
      pllimit: "50",
      plnamespace: "0",
    }),
    fetchImpl,
  );
  let linkPage: { links?: Array<{ title: string }> } | undefined;
  if (linksRes.ok) {
    const linksBody = (await linksRes.json()) as {
      query?: { pages?: Record<string, { links?: Array<{ title: string }> }> };
    };
    linkPage = Object.values(linksBody.query?.pages ?? {})[0];
  }
  const fromLinks = (linkPage?.links ?? []).map((l) => l.title).filter(Boolean);
  const fromSearch = await searchTitlesForPhrase(phrase.trim(), claimText, fetchImpl);
  const candidates = [...new Set([...fromSearch, ...fromLinks])].slice(0, 24);
  const picked = await pickBestCandidateTitle(candidates, phrase.trim(), claimText, fetchImpl);
  const resolved = picked?.title ?? null;
  titleResolveCache.set(key, resolved);
  return resolved;
}

export function wikipediaUrlForTitle(title: string): string {
  return `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
}

/** Build a search hit from a known article title (intro extract, not search snippets). */
export async function wikipediaHitFromTitle(
  title: string,
  fetchImpl: FetchLike,
  subjectHint?: string,
): Promise<SearchHit | null> {
  const response = await fetchImpl(
    wikiApiUrl({
      action: "query",
      prop: "extracts|pageprops",
      ppprop: "disambiguation",
      exintro: "1",
      explaintext: "1",
      redirects: "1",
      titles: title,
    }),
  );
  if (!response.ok) return null;
  const body = (await response.json()) as {
    query?: {
      pages?: Record<
        string,
        { title?: string; extract?: string; missing?: string; pageprops?: { disambiguation?: string } }
      >;
    };
  };
  const page = Object.values(body.query?.pages ?? {}).find((p) => p?.title && p.missing === undefined);
  if (!page?.title) return null;
  if (page.pageprops?.disambiguation !== undefined) return null;
  const extract = page.extract?.trim() ?? "";
  const hint = subjectHint?.trim() || page.title;
  const sentence = extract
    ? pickBestCitationSentence(extract, hint) || cleanWikipediaSnippet(extract, hint)
    : "";
  const content = sentence || extract;
  if (!content || !isMeaningfulFactText(content, page.title)) return null;
  return {
    title: page.title,
    url: wikipediaUrlForTitle(page.title),
    content,
  };
}

export function mergeSearchHits(primary: SearchHit[], extra: SearchHit[]): SearchHit[] {
  const seen = new Set<string>();
  const out: SearchHit[] = [];
  for (const hit of [...primary, ...extra]) {
    const url = hit.url?.trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(hit);
  }
  return out;
}

/** Lead image for one article; deduplicated in-process. */
export async function fetchWikipediaLeadImage(
  title: string,
  fetchImpl: FetchLike,
  signal?: AbortSignal,
): Promise<TopicImageResult | null> {
  const cacheKey = title.trim().toLowerCase();
  if (pageThumbCache.has(cacheKey)) return pageThumbCache.get(cacheKey) ?? null;
  const response = await fetchImpl(
    wikiApiUrl({
      action: "query",
      prop: "pageimages",
      piprop: "thumbnail",
      pithumbsize: "640",
      redirects: "1",
      titles: title,
    }),
    { signal },
  );
  let result: TopicImageResult | null = null;
  if (response.ok) {
    const body = (await response.json()) as {
      query?: { pages?: Record<string, { title?: string; thumbnail?: { source?: string; width?: number; height?: number } }> };
    };
    const page = Object.values(body.query?.pages ?? {})[0];
    const thumb = page?.thumbnail;
    if (thumb?.source) {
      result = {
        heroImageUrl: thumb.source,
        heroImageAlt: page?.title ?? title,
        heroImageCredit: `Wikipedia: ${page?.title ?? title}`,
        thumbWidth: thumb.width,
        thumbHeight: thumb.height,
      };
    }
  }
  pageThumbCache.set(cacheKey, result);
  return result;
}

export async function fetchWikipediaLeadImagesBatch(
  titles: string[],
  fetchImpl: FetchLike,
  signal?: AbortSignal,
): Promise<Map<string, TopicImageResult | null>> {
  const unique = [...new Set(titles.map((t) => t.trim()).filter(Boolean))];
  const out = new Map<string, TopicImageResult | null>();
  const missing: string[] = [];
  for (const title of unique) {
    const cacheKey = title.toLowerCase();
    if (pageThumbCache.has(cacheKey)) {
      out.set(title, pageThumbCache.get(cacheKey) ?? null);
    } else {
      missing.push(title);
    }
  }
  if (missing.length === 0) return out;
  const CHUNK = 20;
  for (let i = 0; i < missing.length; i += CHUNK) {
    const chunk = missing.slice(i, i + CHUNK);
    const response = await fetchImpl(
      wikiApiUrl({
        action: "query",
        prop: "pageimages",
        piprop: "thumbnail",
        pithumbsize: "640",
        redirects: "1",
        titles: chunk.join("|"),
      }),
      { signal },
    );
    if (!response.ok) continue;
    const body = (await response.json()) as {
      query?: { pages?: Record<string, { title?: string; thumbnail?: { source?: string; width?: number; height?: number } }> };
    };
    for (const page of Object.values(body.query?.pages ?? {})) {
      const resolvedTitle = page?.title?.trim();
      if (!resolvedTitle) continue;
      const thumb = page.thumbnail;
      const payload: TopicImageResult | null = thumb?.source
        ? {
            heroImageUrl: thumb.source,
            heroImageAlt: resolvedTitle,
            heroImageCredit: `Wikipedia: ${resolvedTitle}`,
            thumbWidth: thumb.width,
            thumbHeight: thumb.height,
          }
        : null;
      pageThumbCache.set(resolvedTitle.toLowerCase(), payload);
      out.set(resolvedTitle, payload);
    }
  }
  return out;
}

function stripHtml(value: string): string {
  return value
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function wikiApiUrl(params: Record<string, string>): string {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  url.searchParams.set("format", "json");
  url.searchParams.set("origin", "*");
  return url.toString();
}

/** Replace unreliable search snippets with intro plain-text extracts from the article. */
export async function enrichHitsWithExtracts(
  hits: SearchHit[],
  fetchImpl: FetchLike,
  subjectHint?: string,
  claimText?: string,
): Promise<SearchHit[]> {
  const titled = hits.filter((hit) => hit.title?.trim());
  if (titled.length === 0) return hits;
  const titles = titled.map((hit) => hit.title!.trim()).slice(0, 5);
  const response = await fetchImpl(
    wikiApiUrl({
      action: "query",
      prop: "extracts",
      exintro: "1",
      explaintext: "1",
      redirects: "1",
      titles: titles.join("|"),
    }),
  );
  if (!response.ok) return hits;
  const body = (await response.json()) as {
    query?: { pages?: Record<string, { title?: string; extract?: string }> };
  };
  const pages = body.query?.pages ?? {};
  const extractByTitle = new Map<string, string>();
  for (const page of Object.values(pages)) {
    const title = page?.title?.trim();
    const extract = page?.extract?.trim();
    if (title && extract) extractByTitle.set(title.toLowerCase(), extract);
  }
  return hits.map((hit) => {
    const title = hit.title?.trim();
    if (!title) return hit;
    const extract = extractByTitle.get(title.toLowerCase());
    if (!extract || !isMeaningfulFactText(extract, title)) return hit;
    const hint = subjectHint ?? title;
    const sentence =
      pickBestCitationSentence(extract, hint, claimText) ||
      cleanWikipediaSnippet(extract, hint);
    if (!sentence || !isMeaningfulFactText(sentence, title)) return hit;
    return { ...hit, content: sentence };
  });
}

/**
 * Free encyclopedia search. The browser can call it directly (origin=*).
 * Live microphone citations use this so the page never needs a Tavily key.
 */
async function wikiFetch(url: string, fetchImpl: FetchLike, attempt = 0): Promise<Response> {
  const response = await fetchImpl(url);
  if (response.status === 429 && attempt < 3) {
    await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    return wikiFetch(url, fetchImpl, attempt + 1);
  }
  return response;
}

export class WikipediaSearchProvider implements SearchProvider {
  readonly id = "wikipedia";

  constructor(readonly fetchImpl: FetchLike = fetch) {}

  async search(query: string, maxResults: number): Promise<SearchHit[]> {
    const url = new URL("https://en.wikipedia.org/w/api.php");
    url.searchParams.set("action", "query");
    url.searchParams.set("list", "search");
    url.searchParams.set("srsearch", query.slice(0, 300));
    url.searchParams.set("srlimit", String(Math.min(Math.max(maxResults, 1), 20)));
    url.searchParams.set("srprop", "snippet");
    url.searchParams.set("format", "json");
    url.searchParams.set("origin", "*");
    url.searchParams.set("utf8", "1");
    const response = await wikiFetch(url.toString(), this.fetchImpl);
    if (!response.ok) throw new Error(`Wikipedia search failed: HTTP ${response.status}`);
    const body = (await response.json()) as {
      query?: { search?: Array<{ title?: string; snippet?: string }> };
    };
    return (body.query?.search ?? [])
      .filter((row) => row.title)
      .map((row) => {
        const title = row.title!.replace(/ /g, "_");
        return {
          title: row.title,
          url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}`,
          content: stripHtml(row.snippet ?? ""),
        };
      });
  }
}