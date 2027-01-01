import {
  extractLinks,
  extractReadableText,
  extractSitemapLocs,
  distinctPageTitle,
  extractTitle,
  isCommunityOrUtilityUrl,
  isSitemapIndex,
  looksClientRendered,
  normalizeCrawlUrl,
  parseRobotsTxt,
  robotsAllows,
  sameSiteHost,
  shouldSkipUrl,
  stripMarkup,
  type RobotsRules,
} from "./knowledge-html.js";
import { KNOWLEDGE_LIMITS } from "./knowledge-limits.js";
import {
  extractClientRenderedPage,
  extractPublicPageText,
  knowledgeTextFingerprint,
} from "./knowledge-spa.js";
import {
  assertPublicHostname,
  parsePublicHttpUrl,
  type HostResolver,
} from "./knowledge-ssrf.js";

export interface CrawlQueueItem {
  url: string;
  depth: number;
}

export interface CrawlFailure {
  url: string;
  reason: string;
}

export interface CrawlIncluded {
  url: string;
  title: string;
  partial?: boolean;
}

export interface CrawlState {
  seedUrl: string;
  host: string;
  queue: CrawlQueueItem[];
  visited: string[];
  discovered: string[];
  included: CrawlIncluded[];
  skipped: CrawlFailure[];
  failed: CrawlFailure[];
  robots: RobotsRules | null;
  robotsFetched: boolean;
  sitemapFetched: boolean;
  startedAt: number;
  generation?: number;
  refreshing?: boolean;
  seenText?: string[];
  siteTitle?: string;
  stoppedReason?: string;
  pendingSitemaps?: string[];
}

export interface FetchedPage {
  url: string;
  title: string;
  text: string;
  links: string[];
  partial?: boolean;
}

export interface CrawlStepResult {
  state: CrawlState;
  pages: FetchedPage[];
  done: boolean;
}

export interface CrawlDeps {
  fetchImpl: typeof fetch;
  resolveHost: HostResolver;
  tavilyApiKey?: string;
  now?: () => number;
}

function remember(list: CrawlFailure[], url: string, reason: string): void {
  if (list.some((row) => row.url === url && row.reason === reason)) return;
  list.push({ url, reason });
}

function noteDiscovered(state: CrawlState, url: string): void {
  if (!state.discovered) state.discovered = [];
  if (state.discovered.includes(url)) return;
  state.discovered.push(url);
}

function crawlTrap(url: string): string | null {
  try {
    const parsed = new URL(url);
    if ([...parsed.searchParams.keys()].length > 2) return "Skipped a URL with too many query values.";
    const parts = parsed.pathname.split("/").filter(Boolean);
    const seen = new Map<string, number>();
    for (const part of parts) seen.set(part, (seen.get(part) ?? 0) + 1);
    if ([...seen.values()].some((count) => count >= 3)) return "Skipped a repeating crawl path.";
    if (parts.length > 12) return "Skipped a path that is too deep.";
    if (/\/(?:calendar|page)\/\d{3,}/i.test(parsed.pathname)) return "Skipped a calendar or page trap.";
    if (/["']|%22|%27/i.test(parsed.pathname) || /https?:/i.test(parsed.pathname)) {
      return "Skipped a malformed address.";
    }
    return null;
  } catch {
    return "Skipped an invalid address.";
  }
}

function stopCrawl(state: CrawlState, reason: string): void {
  if (!state.stoppedReason) state.stoppedReason = reason;
  state.queue = [];
  state.pendingSitemaps = [];
}

async function readLimited(
  response: Response,
  maxBytes: number,
  truncate: boolean,
): Promise<Uint8Array | { error: string }> {
  const reader = response.body?.getReader();
  if (!reader) {
    try {
      const buf = new Uint8Array(await response.arrayBuffer());
      if (buf.byteLength > maxBytes) {
        if (!truncate) return { error: "The file is larger than the import limit." };
        return buf.subarray(0, maxBytes);
      }
      return buf;
    } catch {
      return { error: "The page could not be fetched." };
    }
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > maxBytes) {
        if (!truncate) {
          await reader.cancel();
          return { error: "The file is larger than the import limit." };
        }
        const keep = maxBytes - total;
        if (keep > 0) chunks.push(value.subarray(0, keep));
        total = maxBytes;
        await reader.cancel();
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } catch {
    return { error: "The page could not be fetched." };
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function fetchPublicUrl(
  rawUrl: string,
  deps: CrawlDeps,
  accept: string,
  opts: { truncate?: boolean; maxBytes?: number } = {},
): Promise<{ url: string; response: Response; bytes: Uint8Array } | { error: string }> {
  let current = rawUrl;
  const maxBytes = opts.maxBytes ?? KNOWLEDGE_LIMITS.maxFetchBytes;
  for (let hop = 0; hop <= KNOWLEDGE_LIMITS.maxRedirects; hop += 1) {
    const parsed = parsePublicHttpUrl(current);
    if ("error" in parsed) return parsed;
    const hostCheck = await assertPublicHostname(parsed.hostname, deps.resolveHost);
    if (!hostCheck.ok) return { error: hostCheck.error };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), KNOWLEDGE_LIMITS.fetchTimeoutMs);
    let response: Response;
    try {
      response = await deps.fetchImpl(parsed.href, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          accept,
          "user-agent": KNOWLEDGE_LIMITS.crawlUserAgent,
        },
      });
    } catch (err) {
      clearTimeout(timer);
      const message = err instanceof Error && err.name === "AbortError"
        ? "The request timed out."
        : "The page could not be fetched.";
      return { error: message };
    }
    clearTimeout(timer);
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) return { error: "The site redirected without a destination." };
      try {
        current = new URL(location, parsed.href).href;
      } catch {
        return { error: "The site redirected to an invalid address." };
      }
      continue;
    }
    const bytes = await readLimited(response, maxBytes, Boolean(opts.truncate));
    if ("error" in bytes) return bytes;
    return { url: parsed.href, response, bytes };
  }
  return { error: "The site redirected too many times." };
}

function withSeedHost(state: CrawlState, url: string): string {
  try {
    const parsed = new URL(url);
    if (sameSiteHost(parsed.hostname, state.host) && parsed.hostname !== state.host) {
      parsed.hostname = state.host;
    }
    return normalizeCrawlUrl(parsed.href) ?? url;
  } catch {
    return url;
  }
}

function enqueue(
  state: CrawlState,
  raw: string,
  depth: number,
): void {
  const normalized = withSeedHost(state, normalizeCrawlUrl(raw) ?? "");
  if (!normalized) return;
  noteDiscovered(state, normalized);
  const trap = crawlTrap(normalized);
  if (trap) {
    remember(state.skipped, normalized, trap);
    return;
  }
  if (shouldSkipUrl(normalized) || isCommunityOrUtilityUrl(normalized)) {
    return;
  }
  let host = "";
  try {
    host = new URL(normalized).hostname;
  } catch {
    return;
  }
  if (!sameSiteHost(host, state.host)) return;
  if (state.visited.includes(normalized)) return;
  if (state.queue.some((item) => item.url === normalized)) return;
  if (state.queue.length >= KNOWLEDGE_LIMITS.safetyMaxQueued) {
    stopCrawl(state, "Import stopped because the site queued more pages than the safety limit allows.");
    return;
  }
  if (!robotsAllows(normalized, state.robots)) {
    remember(state.skipped, normalized, "Blocked by robots.txt.");
    return;
  }
  state.queue.push({ url: normalized, depth });
  state.queue.sort((a, b) => queueRank(a) - queueRank(b));
}

function queueRank(item: CrawlQueueItem): number {
  let parts = 0;
  let statePage = 0;
  try {
    const path = new URL(item.url).pathname.split("/").filter(Boolean);
    parts = path.length;
    statePage = path.includes("state") ? 1 : 0;
  } catch {
    parts = 12;
  }
  return item.depth * 100 + statePage * 20 + parts;
}

export function createCrawlState(seedUrl: string, generation = 1): CrawlState | { error: string } {
  const parsed = parsePublicHttpUrl(seedUrl);
  if ("error" in parsed) return parsed;
  const normalized = normalizeCrawlUrl(parsed.href);
  if (!normalized) return { error: "Enter a valid http or https address." };
  return {
    seedUrl: normalized,
    host: parsed.hostname,
    queue: [{ url: normalized, depth: 0 }],
    visited: [],
    discovered: [normalized],
    included: [],
    skipped: [],
    failed: [],
    robots: null,
    robotsFetched: false,
    sitemapFetched: false,
    startedAt: Date.now(),
    generation,
    seenText: [],
  };
}

async function ensureRobots(state: CrawlState, deps: CrawlDeps): Promise<void> {
  if (state.robotsFetched) return;
  state.robotsFetched = true;
  const robotsUrl = `${new URL(state.seedUrl).origin}/robots.txt`;
  const fetched = await fetchPublicUrl(robotsUrl, deps, "text/plain,*/*", { truncate: true });
  if ("error" in fetched) {
    state.robots = { allow: [], disallow: [], sitemaps: [] };
    return;
  }
  if (fetched.response.status >= 400) {
    state.robots = { allow: [], disallow: [], sitemaps: [] };
    return;
  }
  const text = new TextDecoder().decode(fetched.bytes);
  state.robots = parseRobotsTxt(text);
}

function queueSitemap(state: CrawlState, raw: string): void {
  const normalized = normalizeCrawlUrl(raw);
  if (!normalized) return;
  if (!state.pendingSitemaps) state.pendingSitemaps = [];
  if (state.pendingSitemaps.includes(normalized)) return;
  let host = "";
  try {
    host = new URL(normalized).hostname;
  } catch {
    return;
  }
  if (!sameSiteHost(host, state.host) && !sameSiteHost(host, new URL(state.seedUrl).hostname)) return;
  state.pendingSitemaps.push(normalized);
}

async function ensureSitemap(state: CrawlState, deps: CrawlDeps): Promise<void> {
  if (!state.sitemapFetched) {
    state.sitemapFetched = true;
    for (const candidate of [...(state.robots?.sitemaps ?? []), `${new URL(state.seedUrl).origin}/sitemap.xml`]) {
      queueSitemap(state, candidate);
    }
  }
  let fetchedCount = 0;
  while (fetchedCount < KNOWLEDGE_LIMITS.sitemapFetchesPerBatch && state.pendingSitemaps?.length) {
    const normalized = state.pendingSitemaps.shift()!;
    fetchedCount += 1;
    const fetched = await fetchPublicUrl(normalized, deps, "application/xml,text/xml,*/*", { truncate: true });
    if ("error" in fetched || fetched.response.status >= 400) continue;
    const xml = new TextDecoder().decode(fetched.bytes);
    const locs = extractSitemapLocs(xml);
    if (isSitemapIndex(xml)) {
      for (const loc of locs) queueSitemap(state, loc);
    } else {
      for (const page of locs) enqueue(state, page, 1);
    }
  }
}

async function pageText(
  html: string,
  pageUrl: string,
  deps: CrawlDeps,
  state: CrawlState,
): Promise<{ title: string; text: string; partial: boolean; links: string[]; duplicate?: boolean }> {
  const htmlLinks = extractLinks(html, pageUrl);
  let text = stripMarkup(extractReadableText(html));
  const htmlTitle = extractTitle(html);
  if (!state.siteTitle && htmlTitle) state.siteTitle = htmlTitle;
  let title = distinctPageTitle(htmlTitle, pageUrl, text, state.siteTitle) || pageUrl;
  let partial = false;
  let shared = false;
  const extraLinks: string[] = [];
  if (text.length < 40 || looksClientRendered(html, text)) {
    const fallback = await extractClientRenderedPage(html, pageUrl, deps);
    if (fallback.text.length > text.length) {
      text = fallback.text;
      partial = fallback.partial;
      shared = Boolean(fallback.shared);
    }
    extraLinks.push(...fallback.links.map((href) => {
      try {
        return new URL(href, pageUrl).href;
      } catch {
        return "";
      }
    }).filter(Boolean));
    title = distinctPageTitle(htmlTitle, pageUrl, text, state.siteTitle) || title;
  }
  if (!state.seenText) state.seenText = [];
  let fingerprint = knowledgeTextFingerprint(text);
  let duplicate = Boolean(fingerprint && state.seenText.includes(fingerprint) && pageUrl !== state.seedUrl);
  let genericShared = shared && pageUrl !== state.seedUrl;
  // A repeated shell can hide page copy. Retry the client extract and the public extract before giving up.
  if ((duplicate || genericShared || (partial && text.length < 280)) && pageUrl !== state.seedUrl) {
    if (duplicate || genericShared || text.length < 40 || looksClientRendered(html, text)) {
      const fallback = await extractClientRenderedPage(html, pageUrl, deps);
      const fallbackPrint = knowledgeTextFingerprint(fallback.text);
      if (
        fallback.text.length >= 80 &&
        fallbackPrint &&
        !state.seenText.includes(fallbackPrint) &&
        fallback.text.length > text.length
      ) {
        text = fallback.text;
        partial = fallback.partial;
        shared = Boolean(fallback.shared);
        fingerprint = fallbackPrint;
        duplicate = false;
        genericShared = false;
        title = distinctPageTitle(htmlTitle, pageUrl, text, state.siteTitle) || title;
      }
    }
    if (duplicate || genericShared || (partial && text.length < 280)) {
      const extracted = await extractPublicPageText(pageUrl, deps);
      const nextPrint = knowledgeTextFingerprint(extracted);
      if (extracted.length >= 80 && nextPrint && !state.seenText.includes(nextPrint)) {
        text = extracted;
        partial = false;
        duplicate = false;
        genericShared = false;
        title = distinctPageTitle(htmlTitle, pageUrl, text, state.siteTitle) || title;
      } else if (duplicate || genericShared) {
        return { title, text, partial: true, links: [...htmlLinks, ...extraLinks], duplicate: true };
      } else {
        partial = true;
      }
    }
  }
  if (partial && text.length < 280) partial = true;
  if (/^.{0,120}may refer to\b/i.test(text) || /\(disambiguation\)/i.test(title)) {
    return { title, text: "", partial: false, links: [...htmlLinks, ...extraLinks] };
  }
  title = distinctPageTitle(htmlTitle, pageUrl, text, state.siteTitle) || title;
  if (partial && title && !/\(partial\)$/i.test(title)) title = `${title} (partial)`;
  return { title, text, partial, links: [...htmlLinks, ...extraLinks] };
}

export async function runCrawlBatch(
  state: CrawlState,
  deps: CrawlDeps,
  batchSize = KNOWLEDGE_LIMITS.batchSize,
): Promise<CrawlStepResult> {
  if (!state.discovered) state.discovered = [...state.visited];
  try {
    await ensureRobots(state, deps);
  } catch {
    state.robotsFetched = true;
    state.robots = state.robots ?? { allow: [], disallow: [], sitemaps: [] };
  }
  try {
    await ensureSitemap(state, deps);
  } catch {
    state.sitemapFetched = true;
  }

  const pages: FetchedPage[] = [];
  let processed = 0;
  state.queue.sort((a, b) => queueRank(a) - queueRank(b));
  while (processed < batchSize && state.queue.length) {
    if (state.included.length >= KNOWLEDGE_LIMITS.safetyMaxPages) {
      stopCrawl(state, "Import stopped after the safety limit for collected pages.");
      break;
    }
    if (JSON.stringify(state).length > KNOWLEDGE_LIMITS.safetyMaxStateChars) {
      stopCrawl(state, "Import stopped because the saved crawl state reached its safety size.");
      break;
    }
    const next = state.queue.shift()!;
    if (state.visited.includes(next.url)) continue;
    state.visited.push(next.url);
    noteDiscovered(state, next.url);
    processed += 1;

    const trap = crawlTrap(next.url);
    if (trap) {
      remember(state.skipped, next.url, trap);
      continue;
    }
    if (!robotsAllows(next.url, state.robots)) {
      remember(state.skipped, next.url, "Blocked by robots.txt.");
      continue;
    }
    if (isCommunityOrUtilityUrl(next.url)) {
      remember(state.skipped, next.url, "Skipped a community or utility page.");
      continue;
    }

    let fetched: Awaited<ReturnType<typeof fetchPublicUrl>>;
    try {
      fetched = await fetchPublicUrl(next.url, deps, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8", {
        truncate: true,
        maxBytes: KNOWLEDGE_LIMITS.maxFetchBytes,
      });
    } catch {
      remember(state.failed, next.url, "The page could not be fetched.");
      continue;
    }
    if ("error" in fetched) {
      remember(state.failed, next.url, fetched.error);
      continue;
    }
    const finalUrl = withSeedHost(state, normalizeCrawlUrl(fetched.url) ?? next.url);
    let finalHost = "";
    try {
      finalHost = new URL(finalUrl).hostname;
    } catch {
      remember(state.failed, next.url, "The page resolved to an invalid address.");
      continue;
    }
    if (!sameSiteHost(finalHost, state.host)) {
      remember(state.skipped, next.url, "Redirected off this website.");
      continue;
    }
    if (fetched.response.status >= 400) {
      remember(state.failed, next.url, `The page returned HTTP ${fetched.response.status}.`);
      continue;
    }
    if (state.included.some((page) => page.url === finalUrl)) {
      remember(state.skipped, next.url, "Skipped a page that was already collected.");
      continue;
    }
    const contentType = fetched.response.headers.get("content-type") ?? "";
    if (contentType && !/html|xml|text\/plain/i.test(contentType) && !contentType.includes("text/")) {
      remember(state.skipped, next.url, "Skipped a non-HTML response.");
      continue;
    }
    const htmlBytes = fetched.bytes.byteLength > KNOWLEDGE_LIMITS.maxPageBytes
      ? fetched.bytes.subarray(0, KNOWLEDGE_LIMITS.maxPageBytes)
      : fetched.bytes;
    const html = new TextDecoder("utf-8", { fatal: false }).decode(htmlBytes);
    const extracted = await pageText(html, finalUrl, deps, state);
    if (extracted.duplicate) {
      remember(state.skipped, next.url, "Skipped a page that repeated the same site-wide text.");
    } else if (extracted.text.length < 40) {
      remember(state.skipped, next.url, "No readable text was found.");
    } else if (isCommunityOrUtilityUrl(finalUrl, extracted.title)) {
      remember(state.skipped, next.url, "Skipped a community or utility page.");
    } else {
      if (!state.seenText) state.seenText = [];
      const fingerprint = knowledgeTextFingerprint(extracted.text);
      if (fingerprint) state.seenText.push(fingerprint);
      state.included.push({ url: finalUrl, title: extracted.title, partial: extracted.partial || undefined });
      pages.push({
        url: finalUrl,
        title: extracted.title,
        text: extracted.text,
        links: extracted.links,
        partial: extracted.partial || undefined,
      });
    }
    for (const link of extracted.links) {
      enqueue(state, link, next.depth + 1);
    }
  }

  const pendingMaps = state.pendingSitemaps?.length ?? 0;
  const done = Boolean(state.stoppedReason) || (state.queue.length === 0 && pendingMaps === 0);
  return { state, pages, done };
}

export function crawlProgress(state: CrawlState) {
  const discovered = new Set([
    ...(state.discovered ?? []),
    ...state.visited,
    ...state.queue.map((q) => q.url),
  ]).size;
  return {
    discovered,
    included: state.included.length,
    skipped: state.skipped.length,
    failed: state.failed.length,
    queued: state.queue.length,
    includedLinks: state.included,
    skippedLinks: state.skipped,
    failedLinks: state.failed,
    stoppedReason: state.stoppedReason ?? "",
  };
}
