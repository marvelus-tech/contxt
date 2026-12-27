import { matchTokens } from "./claims.js";
import { cleanWikipediaSnippet, pickBestCitationSentence } from "./snippets.js";
import type { SearchHit, SearchProvider } from "./research.js";

type FetchLike = typeof fetch;

const queryTokenStop = new Set([
  "wonder",
  "wondering",
  "interesting",
  "really",
  "very",
  "just",
  "maybe",
  "like",
  "think",
  "know",
  "said",
  "located",
  "where",
  "they",
  "them",
  "their",
  "there",
  "states",
  "united",
]);

function claimTokensForDisambiguation(claimText: string): string[] {
  return matchTokens(claimText).filter((t) => t.length > 2 && !queryTokenStop.has(t));
}

/** Spoken shorthand that should resolve to a specific article before search. */
function titleLookupOverride(phrase: string, claimText: string): string | undefined {
  const normalized = phrase.trim().toLowerCase();
  const claim = claimText.toLowerCase();
  if (
    normalized === "george bush" &&
    /\b(?:president|presidency)\b/.test(claim) &&
    (/\b199[0-3]\b/.test(claim) || /\b1989\b/.test(claim) || /\b41st\b/.test(claim))
  ) {
    return "George H. W. Bush";
  }
  if (normalized === "apple" && /\b(?:iphone|ipad|macos|macintosh|released|company|stock)\b/.test(claim)) {
    return "Apple Inc.";
  }
  if (normalized === "coffee" && /\bcaffeine\b/.test(claim)) {
    return "Coffee";
  }
  if (normalized === "insulin" && /\b(?:diabetes|treat|treatment|blood sugar)\b/.test(claim)) {
    return "Insulin";
  }
  if (normalized === "soviet union" && /\bdissolv/.test(claim)) {
    return "Dissolution of the Soviet Union";
  }
  return undefined;
}

function scoreDisambiguationTitle(title: string, claimText: string): number {
  const lower = title.toLowerCase();
  let score = 0;
  for (const token of claimTokensForDisambiguation(claimText)) {
    if (lower.includes(token)) score += 2;
    if (token === "dissolved" && lower.includes("dissolution")) score += 8;
    if (token === "independent" && /\b(?:campaign|election|candidacy)\b/.test(lower)) score += 5;
  }
  if (/\bpresiden/.test(claimText) && /\bpresiden/.test(lower)) score += 10;
  if (/\b19[89]\d\b/.test(claimText) && lower.includes("h. w. bush")) score += 12;
  if (/\b199[0-3]\b/.test(claimText) && lower.includes("george w. bush") && !lower.includes("h. w")) {
    score -= 25;
  }
  if (/\b(?:film|uss|library|museum|disambiguation|help:|wikipedia:)\b/i.test(title)) score -= 30;
  if (/\b(?:incident|vomiting|scandal|meme|hoax)\b/i.test(lower)) score -= 35;
  if (lower.split(/\s+/).length <= 5) score += 2;
  return score;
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

  const override = titleLookupOverride(phrase, claimText);
  if (override) {
    titleResolveCache.set(key, override);
    return override;
  }

  const lookup = await fetchImpl(
    wikiApiUrl({
      action: "query",
      titles: phrase.trim(),
      redirects: "1",
      prop: "pageprops",
      ppprop: "disambiguation",
    }),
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
    titleResolveCache.set(key, null);
    return null;
  }
  const canonical = page.title.trim();
  if (!page.pageprops?.disambiguation) {
    titleResolveCache.set(key, canonical);
    return canonical;
  }

  const linksRes = await fetchImpl(
    wikiApiUrl({
      action: "query",
      titles: canonical,
      prop: "links",
      pllimit: "50",
      plnamespace: "0",
    }),
  );
  if (!linksRes.ok) {
    titleResolveCache.set(key, canonical);
    return canonical;
  }
  const linksBody = (await linksRes.json()) as {
    query?: { pages?: Record<string, { links?: Array<{ title: string }> }> };
  };
  const linkPage = Object.values(linksBody.query?.pages ?? {})[0];
  const candidates = (linkPage?.links ?? []).map((l) => l.title).filter(Boolean);
  let best: string | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const candidate of candidates) {
    const s = scoreDisambiguationTitle(candidate, claimText);
    if (s > bestScore) {
      bestScore = s;
      best = candidate;
    }
  }
  const resolved = best != null && bestScore > 2 ? best : null;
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
    if (!extract) return hit;
    const hint = subjectHint ?? title;
    const sentence =
      pickBestCitationSentence(extract, hint, claimText) ||
      cleanWikipediaSnippet(extract, hint);
    if (!sentence) return { ...hit, content: extract };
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
    url.searchParams.set("srlimit", String(Math.min(Math.max(maxResults, 1), 5)));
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