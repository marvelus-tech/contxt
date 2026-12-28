import { digitizeNumbers } from "./numbers.js";
import {
  claimYearFitsArticle,
  normalizeMatchHaystack,
  phraseInHaystack,
  salienceTokensFromClaim,
  scoreArticleForClaim,
  titleMatchesEntityPhrase,
} from "./article-match.js";
import {
  extractEntityPhrases,
  grammaticalSubjectPhrase,
  subjectLookupPhrases,
} from "./entities.js";
import {
  cleanWikipediaSnippet,
  isMeaningfulFactText,
  pickBestCitationSentence,
} from "./snippets.js";
import type { SearchHit, SearchProvider } from "./research.js";

type FetchLike = typeof fetch;

export type TopicImageResult = {
  heroImageUrl?: string;
  heroImageAlt?: string;
  heroImageCredit?: string;
  thumbWidth?: number;
  thumbHeight?: number;
};

export class WikipediaRateLimitError extends Error {
  readonly status = 429;
  constructor(message = "Wikipedia rate limited (HTTP 429)") {
    super(message);
    this.name = "WikipediaRateLimitError";
  }
}

export function isWikipediaRateLimitError(error: unknown): boolean {
  return (
    error instanceof WikipediaRateLimitError ||
    (typeof error === "object" &&
      error !== null &&
      "status" in error &&
      (error as { status?: number }).status === 429)
  );
}

type WikiPage = {
  title: string;
  missing: boolean;
  disambiguation: boolean;
  description: string;
  extract: string;
  thumbnail?: { source?: string; width?: number; height?: number };
};

const PAGE_PROPS =
  "extracts|description|pageimages|pageprops|info";
const responseCaches = new WeakMap<FetchLike, Map<string, unknown>>();
const inflightCaches = new WeakMap<FetchLike, Map<string, Promise<unknown>>>();
const thumbCaches = new WeakMap<FetchLike, Map<string, TopicImageResult | null>>();
const titleResolveCaches = new WeakMap<FetchLike, Map<string, string | null>>();
const defaultFetch: FetchLike = fetch;

function mapFor<T>(store: WeakMap<FetchLike, Map<string, T>>, fetchImpl: FetchLike): Map<string, T> {
  let map = store.get(fetchImpl);
  if (!map) {
    map = new Map();
    store.set(fetchImpl, map);
  }
  return map;
}

export function clearWikipediaCaches(): void {
  responseCaches.delete(defaultFetch);
  inflightCaches.delete(defaultFetch);
  thumbCaches.delete(defaultFetch);
  titleResolveCaches.delete(defaultFetch);
}

export function fetchImplFromProvider(provider: SearchProvider): FetchLike {
  const maybe = provider as SearchProvider & { fetchImpl?: FetchLike };
  return typeof maybe.fetchImpl === "function" ? maybe.fetchImpl : fetch;
}

function wikiApiUrl(params: Record<string, string>): string {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  url.searchParams.set("format", "json");
  url.searchParams.set("origin", "*");
  url.searchParams.set("utf8", "1");
  return url.toString();
}

function cacheKeyForUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const params = [...parsed.searchParams.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    );
    return params.map(([k, v]) => `${k}=${v}`).join("&");
  } catch {
    return url;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryDelayMs(response: Response, attempt: number): number {
  const header = response.headers.get("retry-after");
  const retryAfter = header ? Number(header) : NaN;
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(retryAfter * 1000, 8_000);
  }
  return Math.min(600 * 2 ** attempt, 4_000);
}

function wikiRequestInit(): RequestInit {
  const proc = (globalThis as { process?: { versions?: { node?: string } } }).process;
  if (proc?.versions?.node) {
    return {
      headers: {
        "User-Agent":
          "CNTXT/0.1 (citation research; https://github.com/marvelus-tech/contxt)",
        Accept: "application/json",
      },
    };
  }
  return {};
}

/** Cached Wikipedia GET with bounded 429 retries. Throws on persistent rate limits. */
export async function wikiFetch(
  url: string,
  fetchImpl: FetchLike,
  attempt = 0,
): Promise<Response> {
  const key = cacheKeyForUrl(url);
  const responseCache = mapFor(responseCaches, fetchImpl);
  const inflight = mapFor(inflightCaches, fetchImpl);
  if (attempt === 0 && responseCache.has(key)) {
    const cached = responseCache.get(key);
    return new Response(JSON.stringify(cached), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  if (attempt === 0 && inflight.has(key)) {
    const cached = await inflight.get(key);
    return new Response(JSON.stringify(cached), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  const run = (async () => {
    const response = await fetchImpl(url, wikiRequestInit());
    if (response.status === 429) {
      if (attempt < 3) {
        await sleep(retryDelayMs(response, attempt));
        const retried = await wikiFetch(url, fetchImpl, attempt + 1);
        return retried.json();
      }
      throw new WikipediaRateLimitError();
    }
    if (!response.ok) {
      const error = new Error(`Wikipedia request failed: HTTP ${response.status}`) as Error & {
        status?: number;
      };
      error.status = response.status;
      throw error;
    }
    const body = await response.json();
    mapFor(responseCaches, fetchImpl).set(key, body);
    return body;
  })();

  if (attempt === 0) inflight.set(key, run);
  try {
    const body = await run;
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  } finally {
    if (attempt === 0) inflight.delete(key);
  }
}

async function wikiJson(url: string, fetchImpl: FetchLike): Promise<unknown> {
  const response = await wikiFetch(url, fetchImpl);
  return response.json();
}

async function wikiJsonOrNull(url: string, fetchImpl: FetchLike): Promise<unknown | null> {
  try {
    return await wikiJson(url, fetchImpl);
  } catch (error) {
    if (isWikipediaRateLimitError(error)) throw error;
    return null;
  }
}

function isDisambiguationPage(page: {
  title?: string;
  description?: string;
  extract?: string;
  pageprops?: { disambiguation?: string };
}): boolean {
  if (page.pageprops?.disambiguation !== undefined) return true;
  const description = (page.description ?? "").toLowerCase();
  if (description.includes("topics referred to by the same term")) return true;
  if (description.includes("wikimedia disambiguation")) return true;
  const extract = page.extract ?? "";
  return /\bmay refer to:\b/i.test(extract) || /\bmost commonly refers to:\b/i.test(extract);
}

function asWikiPage(page: {
  title?: string;
  missing?: string;
  description?: string;
  extract?: string;
  thumbnail?: { source?: string; width?: number; height?: number };
  pageprops?: { disambiguation?: string };
}): WikiPage | null {
  const title = page.title?.trim();
  if (!title) return null;
  return {
    title,
    missing: page.missing !== undefined,
    disambiguation: isDisambiguationPage(page),
    description: page.description?.trim() ?? "",
    extract: page.extract?.trim() ?? "",
    thumbnail: page.thumbnail,
  };
}

function rememberThumb(page: WikiPage, fetchImpl: FetchLike): void {
  const thumb = page.thumbnail;
  const payload: TopicImageResult | null = thumb?.source
    ? {
        heroImageUrl: thumb.source,
        heroImageAlt: page.title,
        heroImageCredit: `Wikipedia: ${page.title}`,
        thumbWidth: thumb.width,
        thumbHeight: thumb.height,
      }
    : null;
  mapFor(thumbCaches, fetchImpl).set(page.title.toLowerCase(), payload);
}

function followTitle(
  requested: string,
  normalized: Array<{ from: string; to: string }>,
  redirects: Array<{ from: string; to: string }>,
): string {
  let title = requested;
  for (let i = 0; i < 4; i += 1) {
    const norm = normalized.find((row) => row.from === title);
    if (norm) title = norm.to;
    const redir = redirects.find((row) => row.from === title);
    if (redir) title = redir.to;
    else if (!norm) break;
  }
  return title;
}

async function fetchPagesByTitles(
  titles: string[],
  fetchImpl: FetchLike,
  introOnly = true,
): Promise<Map<string, WikiPage>> {
  const unique = [...new Set(titles.map((t) => t.trim()).filter(Boolean))];
  const out = new Map<string, WikiPage>();
  if (unique.length === 0) return out;
  const CHUNK = 20;
  for (let i = 0; i < unique.length; i += CHUNK) {
    const chunk = unique.slice(i, i + CHUNK);
    const params: Record<string, string> = {
      action: "query",
      prop: PAGE_PROPS,
      redirects: "1",
      titles: chunk.join("|"),
      ppprop: "disambiguation",
      piprop: "thumbnail",
      pithumbsize: "640",
      pilimit: "max",
      explaintext: "1",
      exlimit: "max",
    };
    if (introOnly) params.exintro = "1";
    const body = (await wikiJsonOrNull(wikiApiUrl(params), fetchImpl)) as {
      query?: {
        normalized?: Array<{ from: string; to: string }>;
        redirects?: Array<{ from: string; to: string }>;
        pages?: Record<
          string,
          {
            title?: string;
            missing?: string;
            description?: string;
            extract?: string;
            thumbnail?: { source?: string; width?: number; height?: number };
            pageprops?: { disambiguation?: string };
          }
        >;
      };
    };
    if (!body) continue;
    const pages = Object.values(body.query?.pages ?? {})
      .map(asWikiPage)
      .filter((page): page is WikiPage => !!page);
    const byTitle = new Map(pages.map((page) => [page.title.toLowerCase(), page]));
    for (const page of pages) {
      if (!page.missing) {
        out.set(page.title.toLowerCase(), page);
        rememberThumb(page, fetchImpl);
      }
    }
    const normalized = body.query?.normalized ?? [];
    const redirects = body.query?.redirects ?? [];
    for (const requested of chunk) {
      const resolved = followTitle(requested, normalized, redirects);
      const page = byTitle.get(resolved.toLowerCase());
      if (page && !page.missing) out.set(requested.toLowerCase(), page);
    }
    // Loose mocks may return a single unrelated page for any titles= query.
    if (pages.length === 1 && !pages[0]!.missing && chunk.length === 1) {
      out.set(chunk[0]!.toLowerCase(), pages[0]!);
    }
  }
  return out;
}

async function prefixSearchTitles(
  phrase: string,
  fetchImpl: FetchLike,
  limit = 8,
): Promise<string[]> {
  const body = (await wikiJsonOrNull(
    wikiApiUrl({
      action: "query",
      list: "prefixsearch",
      pssearch: phrase,
      pslimit: String(limit),
      psnamespace: "0",
    }),
    fetchImpl,
  )) as { query?: { prefixsearch?: Array<{ title?: string }> } } | null;
  return (body?.query?.prefixsearch ?? [])
    .map((row) => row.title?.trim() ?? "")
    .filter(Boolean);
}

async function searchTitles(
  query: string,
  fetchImpl: FetchLike,
  limit = 8,
): Promise<string[]> {
  const body = (await wikiJsonOrNull(
    wikiApiUrl({
      action: "query",
      list: "search",
      srsearch: query.slice(0, 280),
      srlimit: String(limit),
      srprop: "snippet",
    }),
    fetchImpl,
  )) as { query?: { search?: Array<{ title?: string }> } } | null;
  return (body?.query?.search ?? []).map((row) => row.title?.trim() ?? "").filter(Boolean);
}

async function disambiguationLinks(
  title: string,
  fetchImpl: FetchLike,
): Promise<string[]> {
  const body = (await wikiJsonOrNull(
    wikiApiUrl({
      action: "query",
      titles: title,
      prop: "links",
      pllimit: "40",
      plnamespace: "0",
      redirects: "1",
    }),
    fetchImpl,
  )) as {
    query?: { pages?: Record<string, { links?: Array<{ title?: string }> }> };
  } | null;
  const page = Object.values(body?.query?.pages ?? {})[0];
  return (page?.links ?? []).map((link) => link.title?.trim() ?? "").filter(Boolean);
}

function subjectTokens(subject: string): string[] {
  return subject
    .toLowerCase()
    .replace(/^the\s+/, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 1);
}

function isBareNumberToken(token: string): boolean {
  return /^\d+$/.test(token) || /^(?:19|20)\d{2}$/.test(token);
}

function remainingClaimTokens(claimText: string, subject: string): string[] {
  const subjectSet = new Set(subjectTokens(subject));
  return salienceTokensFromClaim(digitizeNumbers(claimText)).filter(
    (token) => !subjectSet.has(token) && token.length > 2 && !isBareNumberToken(token),
  );
}

function pageHaystack(page: WikiPage): string {
  return `${page.title} ${page.description} ${page.extract}`;
}

function titleCarriesSubject(title: string, subject: string): boolean {
  if (titleMatchesEntityPhrase(title, subject)) return true;
  const tokens = subjectTokens(subject);
  if (tokens.length === 0) return false;
  const hay = normalizeMatchHaystack(title);
  return tokens.every((token) => hay.includes(token));
}

function titleSubjectRank(title: string, subject: string): number {
  const titleNorm = normalizeMatchHaystack(title);
  const subjectNorm = normalizeMatchHaystack(subject.replace(/^the\s+/i, ""));
  if (!subjectNorm) return 0;
  if (titleNorm === subjectNorm) return 4;
  if (titleNorm.startsWith(`${subjectNorm} `) || titleNorm.startsWith(`${subjectNorm}(`)) return 3;
  if (titleNorm.startsWith(subjectNorm)) return 3;
  if (titleCarriesSubject(title, subject)) return 1;
  return 0;
}

function senseOverlap(page: WikiPage, claimText: string, subject: string): number {
  const remaining = remainingClaimTokens(claimText, subject);
  if (remaining.length === 0) return 1;
  const hay = normalizeMatchHaystack(pageHaystack(page));
  const hits = remaining.filter((token) => hay.includes(token));
  return hits.length / remaining.length;
}

function isNarrowTitle(title: string, subject: string, claimText: string): boolean {
  if (/^list of\b/i.test(title) && !/\blist of\b/i.test(claimText)) return true;
  if (
    /\b(?:incident|scandal|vomiting|airport|high school|intercontinental)\b/i.test(title) &&
    !phraseInHaystack(title, claimText)
  ) {
    return true;
  }
  const extra = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2 && !subjectTokens(subject).includes(token));
  const claimNorm = normalizeMatchHaystack(claimText);
  const unexplained = extra.filter((token) => !claimNorm.includes(token));
  return unexplained.length >= 3 && !titleCarriesSubject(title, subject);
}

function scoreCandidate(
  page: WikiPage,
  claimText: string,
  subject: string,
  canonicalTitle?: string,
): number {
  if (page.missing || page.disambiguation) return Number.NEGATIVE_INFINITY;
  let score = scoreArticleForClaim(page.title, pageHaystack(page), claimText, subject);
  if (canonicalTitle && page.title.toLowerCase() === canonicalTitle.toLowerCase()) {
    score += 40;
  }
  const rank = titleSubjectRank(page.title, subject);
  if (rank >= 3) score += 48;
  else if (rank === 1) score += 12;
  else if (phraseInHaystack(subject, pageHaystack(page))) score += 8;
  else score -= 30;
  score += senseOverlap(page, claimText, subject) * 50;
  const yearFit = claimYearFitsArticle(claimText, pageHaystack(page));
  if (yearFit === true) score += 20;
  if (yearFit === false) score -= 28;
  if (isNarrowTitle(page.title, subject, claimText)) score -= 35;
  const extraTitleTokens = page.title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2 && !subjectTokens(subject).includes(token));
  const claimNorm = normalizeMatchHaystack(claimText);
  for (const token of extraTitleTokens) {
    score -= claimNorm.includes(token) ? 3 : 16;
  }
  if (page.description) score += 4;
  return score;
}

function canonicalSenseIsStrong(
  page: WikiPage,
  claimText: string,
  subject: string,
): boolean {
  if (page.disambiguation || page.missing) return false;
  const remaining = remainingClaimTokens(claimText, subject);
  if (remaining.length === 0) return true;
  const overlap = senseOverlap(page, claimText, subject);
  if (overlap >= 0.2) return true;
  // A matching year alone is not enough to accept an article.
  // Main article intros often omit a year or secondary noun; keep them unless
  // the leftover claim tokens clearly describe a different sense.
  const distinctive = remaining.filter((token) => token.length > 4);
  return distinctive.length === 0 || overlap > 0;
}

function pickBestPage(
  pages: WikiPage[],
  claimText: string,
  subject: string,
  canonicalTitle?: string,
): WikiPage | null {
  let best: WikiPage | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const page of pages) {
    const score = scoreCandidate(page, claimText, subject, canonicalTitle);
    if (score > bestScore) {
      bestScore = score;
      best = page;
    }
  }
  if (!best || bestScore < 12) return null;
  const subjectHay = `${best.title} ${pageHaystack(best)}`;
  if (subject && !titleCarriesSubject(best.title, subject) && !phraseInHaystack(subject, subjectHay)) {
    return null;
  }
  return best;
}

function citationFromExtract(
  extract: string,
  title: string,
  subject: string,
  claimText: string,
): string {
  const sentence =
    pickBestCitationSentence(extract, title, claimText) ||
    cleanWikipediaSnippet(extract, title);
  if (sentence && isMeaningfulFactText(sentence, title) && /[.!?]["')\]]?$/u.test(sentence.trim())) {
    return sentence;
  }
  return "";
}

function detailTokensForArticle(claimText: string, _title: string): string[] {
  return salienceTokensFromClaim(claimText).filter((token) => token.length > 2);
}

async function citationForPage(
  page: WikiPage,
  claimText: string,
  subject: string,
  fetchImpl: FetchLike,
): Promise<string> {
  let sentence = citationFromExtract(page.extract, page.title, subject, claimText);
  const remaining = detailTokensForArticle(claimText, page.title);
  const tokenHits = (text: string) => {
    const hay = normalizeMatchHaystack(text);
    return remaining.filter((token) => hay.includes(token)).length;
  };
  const detailNouns = remaining.filter((token) => !/^(?:19|20)\d{2}$/.test(token));
  const nounHits = (text: string) => {
    const hay = normalizeMatchHaystack(text);
    return detailNouns.filter((token) => {
      if (hay.includes(token)) return true;
      if (token === "tallest" && hay.includes("highest")) return true;
      if (token === "highest" && hay.includes("tallest")) return true;
      if (token === "dissolved" && hay.includes("dissolution")) return true;
      return false;
    }).length;
  };
  const yearCovered =
    claimYearFitsArticle(claimText, sentence || page.extract) === true ||
    claimYearFitsArticle(claimText, page.extract) == null;
  const introCoversNouns =
    detailNouns.length === 0 || nounHits(sentence) >= detailNouns.length;
  if (!sentence || !introCoversNouns || !yearCovered) {
    const full = await fetchPagesByTitles([page.title], fetchImpl, false);
    const fullPage = full.get(page.title.toLowerCase());
    if (fullPage?.extract) {
      const better = citationFromExtract(fullPage.extract, page.title, subject, claimText);
      if (better && (!sentence || nounHits(better) > nounHits(sentence))) {
        sentence = better;
      }
    }
  }
  if (sentence) return sentence;
  return citationFromExtract(page.extract, page.title, subject, claimText);
}

async function resolveSubjectPage(
  claimText: string,
  fetchImpl: FetchLike,
): Promise<{ page: WikiPage; subject: string } | null> {
  const subject = grammaticalSubjectPhrase(claimText) ?? "";
  const phrases = subjectLookupPhrases(claimText);
  if (phrases.length === 0 && !subject) return null;

  const direct = await fetchPagesByTitles(phrases.slice(0, 12), fetchImpl, true);
  const subjectPage =
    (subject && (direct.get(subject.toLowerCase()) || direct.get(subject))) ||
    phrases.map((phrase) => direct.get(phrase.toLowerCase())).find(Boolean) ||
    null;

  const uniqueDirect = [...new Map(
    [...direct.values()].map((page) => [page.title.toLowerCase(), page]),
  ).values()];

  const specificEarly = specificNumberedEntity(claimText);
  if (
    subjectPage &&
    !subjectPage.disambiguation &&
    !(specificEarly && pageMissesSpecificEntity(subjectPage, specificEarly)) &&
    canonicalSenseIsStrong(subjectPage, claimText, subject || subjectPage.title)
  ) {
    return { page: subjectPage, subject: specificEarly || subject || subjectPage.title };
  }

  const prefixSeed = subject || phrases[0] || "";
  const rankedTitles: string[] = [];
  const seenTitles = new Set<string>();
  const pushTitle = (title: string) => {
    const key = title.trim().toLowerCase();
    if (!key || seenTitles.has(key)) return;
    seenTitles.add(key);
    rankedTitles.push(title.trim());
  };
  // Prefix/intitle search ranks primary senses first; disambiguation links are alphabetical.
  if (prefixSeed) {
    for (const title of await prefixSearchTitles(prefixSeed, fetchImpl, 10)) pushTitle(title);
    for (const title of await searchTitles(`intitle:${prefixSeed}`, fetchImpl, 10)) pushTitle(title);
  }
  if (subjectPage?.disambiguation) {
    const links = await disambiguationLinks(subjectPage.title, fetchImpl);
    links
      .sort((a, b) => titleSubjectRank(b, prefixSeed) - titleSubjectRank(a, prefixSeed))
      .forEach(pushTitle);
  }
  for (const page of uniqueDirect) {
    if (!page.disambiguation) pushTitle(page.title);
  }

  let candidates = rankedTitles.slice(0, 20);
  let fetched = await fetchPagesByTitles(candidates, fetchImpl, true);
  let pages = [...new Map(
    [...fetched.values()].map((page) => [page.title.toLowerCase(), page]),
  ).values()].filter((page) => !page.disambiguation && !page.missing);

  let picked = pickBestPage(
    pages,
    claimText,
    subject || prefixSeed,
    subjectPage && !subjectPage.disambiguation ? subjectPage.title : undefined,
  );

  const pickedOverlap = picked
    ? senseOverlap(picked, claimText, subject || picked.title)
    : 0;
  if (!picked || pickedOverlap < 0.15) {
    const remaining = remainingClaimTokens(claimText, subject).slice(0, 6);
    const searchQuery = [`"${subject || prefixSeed}"`, ...remaining].filter(Boolean).join(" ");
    const searched = await searchTitles(searchQuery, fetchImpl, 8);
    for (const title of searched) {
      if (!candidates.includes(title)) candidates.push(title);
    }
    candidates = candidates.slice(0, 24);
    fetched = await fetchPagesByTitles(candidates, fetchImpl, true);
    pages = [...new Map(
      [...fetched.values()].map((page) => [page.title.toLowerCase(), page]),
    ).values()].filter((page) => !page.disambiguation && !page.missing);
    picked = pickBestPage(
      pages,
      claimText,
      subject || prefixSeed,
      subjectPage && !subjectPage.disambiguation ? subjectPage.title : undefined,
    );
  }

  if (!picked && subjectPage && !subjectPage.disambiguation) {
    picked = subjectPage;
  }
  const specific = specificNumberedEntity(claimText);
  if (specific && (!picked || pageMissesSpecificEntity(picked, specific))) {
    const specificPages = await fetchPagesByTitles([specific], fetchImpl, true);
    const specificPage = [...specificPages.values()].find(
      (page) => !page.missing && !page.disambiguation,
    );
    if (specificPage) picked = specificPage;
    else if (picked && pageMissesSpecificEntity(picked, specific)) picked = null;
  }
  if (!picked) return null;
  const spoken = specific || subject || prefixSeed;
  if (spoken && !pageMatchesSpokenTopic(picked, spoken)) return null;
  return { page: picked, subject: spoken || picked.title };
}

function pageMatchesSpokenTopic(page: WikiPage, spoken: string): boolean {
  if (!spoken.trim()) return true;
  if (titleCarriesSubject(page.title, spoken)) return true;
  const opening = `${page.title} ${page.extract.slice(0, 320)}`;
  if (phraseInHaystack(spoken, opening)) return true;
  const tokens = subjectTokens(spoken).filter((token) => token.length > 3);
  if (tokens.length === 0) return false;
  const hay = normalizeMatchHaystack(opening);
  const hits = tokens.filter((token) => hay.includes(token)).length;
  return hits >= Math.ceil(tokens.length / 2);
}

function citationMatchesPage(text: string, pageTitle: string, spoken: string, claimText: string): boolean {
  const hay = normalizeMatchHaystack(text);
  const titleTokens = subjectTokens(pageTitle).filter((token) => token.length > 3);
  const spokenTokens = subjectTokens(spoken).filter((token) => token.length > 3);
  const claimTokens = subjectTokens(claimText).filter((token) => token.length > 3);
  const namesPage = titleTokens.some((token) => hay.includes(token));
  const namesSpoken = spokenTokens.some((token) => hay.includes(token));
  const sharesClaim = claimTokens.some((token) => hay.includes(token));
  // The page gate already checked the article. Reject only a pronoun sentence
  // that names neither the article nor the spoken claim.
  if (/^(?:he|she|they|it|this|that)\b/i.test(text.trim()) && !namesPage && !namesSpoken && !sharesClaim) return false;
  return true;
}

function specificNumberedEntity(claimText: string): string | undefined {
  return extractEntityPhrases(claimText).find(
    (phrase) => /\b\d{1,3}\b/.test(phrase) && !/\b(?:1\d{3}|20\d{2})\b/.test(phrase),
  );
}

function pageMissesSpecificEntity(page: WikiPage, specific: string): boolean {
  const title = page.title.toLowerCase();
  const want = specific.toLowerCase();
  if (title.includes(want)) return false;
  const head = want.replace(/\s+\d+\s*$/, "").trim();
  return Boolean(head) && (title === head || title.startsWith(`${head} `));
}

/** Resolve spoken subject to a single Wikipedia article title (redirects + disambiguation). */
export async function resolveWikipediaTitle(
  phrase: string,
  claimText: string,
  fetchImpl: FetchLike,
): Promise<string | null> {
  const key = `${phrase.toLowerCase()}::${claimText.toLowerCase().slice(0, 120)}`;
  const titleResolveCache = mapFor(titleResolveCaches, fetchImpl);
  if (titleResolveCache.has(key)) return titleResolveCache.get(key) ?? null;
  const resolved = await resolveSubjectPage(claimText || phrase, fetchImpl);
  const title = resolved?.page.title ?? null;
  titleResolveCache.set(key, title);
  return title;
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
  const pages = await fetchPagesByTitles([title], fetchImpl, true);
  const page = pages.get(title.toLowerCase()) ?? [...pages.values()][0];
  if (!page || page.missing || page.disambiguation) return null;
  const hint = subjectHint?.trim() || page.title;
  const sentence = citationFromExtract(page.extract, page.title, hint, hint);
  const content = sentence;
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
  _signal?: AbortSignal,
): Promise<TopicImageResult | null> {
  const cacheKey = title.trim().toLowerCase();
  const pageThumbCache = mapFor(thumbCaches, fetchImpl);
  if (pageThumbCache.has(cacheKey)) return pageThumbCache.get(cacheKey) ?? null;
  const url = wikiApiUrl({
    action: "query",
    prop: "pageimages",
    piprop: "thumbnail",
    pithumbsize: "640",
    redirects: "1",
    titles: title,
  });
  let result: TopicImageResult | null = null;
  try {
    const body = (await wikiJson(url, fetchImpl)) as {
      query?: {
        pages?: Record<
          string,
          { title?: string; thumbnail?: { source?: string; width?: number; height?: number } }
        >;
      };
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
    if (page?.title) pageThumbCache.set(page.title.toLowerCase(), result);
    pageThumbCache.set(cacheKey, result);
    return result;
  } catch (error) {
    if (isWikipediaRateLimitError(error)) throw error;
    pageThumbCache.set(cacheKey, null);
    return null;
  }
}

export async function fetchWikipediaLeadImagesBatch(
  titles: string[],
  fetchImpl: FetchLike,
  _signal?: AbortSignal,
): Promise<Map<string, TopicImageResult | null>> {
  const unique = [...new Set(titles.map((t) => t.trim()).filter(Boolean))];
  const out = new Map<string, TopicImageResult | null>();
  const missing: string[] = [];
  const pageThumbCache = mapFor(thumbCaches, fetchImpl);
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
    const body = (await wikiJsonOrNull(
      wikiApiUrl({
        action: "query",
        prop: "pageimages",
        piprop: "thumbnail",
        pithumbsize: "640",
        redirects: "1",
        titles: chunk.join("|"),
      }),
      fetchImpl,
    )) as {
      query?: {
        pages?: Record<
          string,
          { title?: string; thumbnail?: { source?: string; width?: number; height?: number } }
        >;
      };
    } | null;
    if (!body) continue;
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

/** Replace unreliable search snippets with intro plain-text extracts from the article. */
export async function enrichHitsWithExtracts(
  hits: SearchHit[],
  fetchImpl: FetchLike,
  subjectHint?: string,
  claimText?: string,
): Promise<SearchHit[]> {
  const titled = hits.filter((hit) => hit.title?.trim());
  if (titled.length === 0) return hits;
  const titles = titled.map((hit) => hit.title!.trim()).slice(0, 8);
  const pages = await fetchPagesByTitles(titles, fetchImpl, true);
  return hits.map((hit) => {
    const title = hit.title?.trim();
    if (!title) return hit;
    const page = pages.get(title.toLowerCase());
    const extract = page?.extract;
    if (!extract || !isMeaningfulFactText(extract, title)) return hit;
    const hint = subjectHint ?? title;
    const sentence =
      pickBestCitationSentence(extract, hint, claimText) ||
      cleanWikipediaSnippet(extract, hint);
    if (!sentence || !isMeaningfulFactText(sentence, title)) return hit;
    return { ...hit, content: sentence, title: page?.title ?? title };
  });
}

export type WikipediaCitation = {
  text: string;
  sourceUrl: string;
  sourceTitle: string;
};

/** Subject-first Wikipedia citation for one spoken claim. */
export async function citeWikipediaClaim(
  claimText: string,
  fetchImpl: FetchLike,
): Promise<WikipediaCitation | null> {
  const resolved = await resolveSubjectPage(claimText, fetchImpl);
  if (!resolved) return null;
  const text = await citationForPage(
    resolved.page,
    claimText,
    resolved.subject,
    fetchImpl,
  );
  if (!text || !isMeaningfulFactText(text, resolved.page.title)) return null;
  if (!citationMatchesPage(text, resolved.page.title, resolved.subject, claimText)) return null;
  return {
    text,
    sourceUrl: wikipediaUrlForTitle(resolved.page.title),
    sourceTitle: resolved.page.title,
  };
}

/**
 * Free encyclopedia search. The browser can call it directly (origin=*).
 * Live microphone citations use this so the page never needs a Tavily key.
 */
export class WikipediaSearchProvider implements SearchProvider {
  readonly id = "wikipedia";

  constructor(readonly fetchImpl: FetchLike = fetch) {}

  async search(query: string, maxResults: number): Promise<SearchHit[]> {
    const url = wikiApiUrl({
      action: "query",
      list: "search",
      srsearch: query.slice(0, 300),
      srlimit: String(Math.min(Math.max(maxResults, 1), 20)),
      srprop: "snippet",
    });
    const body = (await wikiJson(url, this.fetchImpl)) as {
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
