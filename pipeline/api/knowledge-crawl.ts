import {
  extractLinks,
  extractReadableText,
  extractSitemapLocs,
  extractTitle,
  isSitemapIndex,
  normalizeCrawlUrl,
  parseRobotsTxt,
  robotsAllows,
  sameSiteHost,
  shouldSkipUrl,
  type RobotsRules,
} from "./knowledge-html.js";
import { KNOWLEDGE_LIMITS } from "./knowledge-limits.js";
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

export interface CrawlState {
  seedUrl: string;
  host: string;
  queue: CrawlQueueItem[];
  visited: string[];
  included: { url: string; title: string }[];
  skipped: CrawlFailure[];
  failed: CrawlFailure[];
  robots: RobotsRules | null;
  robotsFetched: boolean;
  sitemapFetched: boolean;
  startedAt: number;
}

export interface FetchedPage {
  url: string;
  title: string;
  text: string;
  links: string[];
}

export interface CrawlStepResult {
  state: CrawlState;
  pages: FetchedPage[];
  done: boolean;
}

export interface CrawlDeps {
  fetchImpl: typeof fetch;
  resolveHost: HostResolver;
  now?: () => number;
}

function remember(list: CrawlFailure[], url: string, reason: string): void {
  if (list.some((row) => row.url === url && row.reason === reason)) return;
  list.push({ url, reason });
}

async function readLimited(response: Response, maxBytes: number): Promise<Uint8Array | { error: string }> {
  const length = Number(response.headers.get("content-length") ?? "0");
  if (length > maxBytes) return { error: "The file is larger than the import limit." };
  try {
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength > maxBytes) return { error: "The file is larger than the import limit." };
    return buf;
  } catch {
    return { error: "The page could not be fetched." };
  }
}

export async function fetchPublicUrl(
  rawUrl: string,
  deps: CrawlDeps,
  accept: string,
): Promise<{ url: string; response: Response; bytes: Uint8Array } | { error: string }> {
  let current = rawUrl;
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
    const bytes = await readLimited(response, KNOWLEDGE_LIMITS.maxPageBytes);
    if ("error" in bytes) return bytes;
    return { url: parsed.href, response, bytes };
  }
  return { error: "The site redirected too many times." };
}

function enqueue(
  state: CrawlState,
  raw: string,
  depth: number,
): void {
  if (depth > KNOWLEDGE_LIMITS.maxDepth) return;
  const normalized = normalizeCrawlUrl(raw);
  if (!normalized) return;
  if (shouldSkipUrl(normalized)) {
    remember(state.skipped, normalized, "Skipped a non-page file.");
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
  if (state.visited.length + state.queue.length >= KNOWLEDGE_LIMITS.maxPages * 3) return;
  if (!robotsAllows(normalized, state.robots)) {
    remember(state.skipped, normalized, "Blocked by robots.txt.");
    return;
  }
  state.queue.push({ url: normalized, depth });
}

export function createCrawlState(seedUrl: string): CrawlState | { error: string } {
  const parsed = parsePublicHttpUrl(seedUrl);
  if ("error" in parsed) return parsed;
  const normalized = normalizeCrawlUrl(parsed.href);
  if (!normalized) return { error: "Enter a valid http or https address." };
  return {
    seedUrl: normalized,
    host: parsed.hostname,
    queue: [{ url: normalized, depth: 0 }],
    visited: [],
    included: [],
    skipped: [],
    failed: [],
    robots: null,
    robotsFetched: false,
    sitemapFetched: false,
    startedAt: Date.now(),
  };
}

async function ensureRobots(state: CrawlState, deps: CrawlDeps): Promise<void> {
  if (state.robotsFetched) return;
  state.robotsFetched = true;
  const robotsUrl = `${new URL(state.seedUrl).origin}/robots.txt`;
  const fetched = await fetchPublicUrl(robotsUrl, deps, "text/plain,*/*");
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

async function ensureSitemap(state: CrawlState, deps: CrawlDeps): Promise<void> {
  if (state.sitemapFetched) return;
  state.sitemapFetched = true;
  const candidates = [
    ...(state.robots?.sitemaps ?? []),
    `${new URL(state.seedUrl).origin}/sitemap.xml`,
  ];
  const seen = new Set<string>();
  for (const candidate of candidates.slice(0, 3)) {
    const normalized = normalizeCrawlUrl(candidate);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    let host = "";
    try {
      host = new URL(normalized).hostname;
    } catch {
      continue;
    }
    if (!sameSiteHost(host, state.host) && !sameSiteHost(host, new URL(state.seedUrl).hostname)) {
      continue;
    }
    const fetched = await fetchPublicUrl(normalized, deps, "application/xml,text/xml,*/*");
    if ("error" in fetched || fetched.response.status >= 400) continue;
    const xml = new TextDecoder().decode(fetched.bytes);
    const locs = extractSitemapLocs(xml);
    if (isSitemapIndex(xml)) {
      for (const loc of locs.slice(0, 2)) {
        const child = await fetchPublicUrl(loc, deps, "application/xml,text/xml,*/*");
        if ("error" in child || child.response.status >= 400) continue;
        for (const page of extractSitemapLocs(new TextDecoder().decode(child.bytes))) {
          enqueue(state, page, 1);
        }
      }
    } else {
      for (const page of locs) enqueue(state, page, 1);
    }
  }
}

export async function runCrawlBatch(
  state: CrawlState,
  deps: CrawlDeps,
  batchSize = KNOWLEDGE_LIMITS.batchSize,
): Promise<CrawlStepResult> {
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
  while (processed < batchSize && state.queue.length) {
    if (state.included.length >= KNOWLEDGE_LIMITS.maxPages) {
      state.queue = [];
      break;
    }
    const next = state.queue.shift()!;
    if (state.visited.includes(next.url)) continue;
    state.visited.push(next.url);
    processed += 1;

    if (!robotsAllows(next.url, state.robots)) {
      remember(state.skipped, next.url, "Blocked by robots.txt.");
      continue;
    }

    let fetched: Awaited<ReturnType<typeof fetchPublicUrl>>;
    try {
      fetched = await fetchPublicUrl(next.url, deps, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8");
    } catch {
      remember(state.failed, next.url, "The page could not be fetched.");
      continue;
    }
    if ("error" in fetched) {
      remember(state.failed, next.url, fetched.error);
      continue;
    }
    const finalUrl = normalizeCrawlUrl(fetched.url) ?? next.url;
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
    const contentType = fetched.response.headers.get("content-type") ?? "";
    if (contentType && !/html|xml|text\/plain/i.test(contentType) && !contentType.includes("text/")) {
      remember(state.skipped, next.url, "Skipped a non-HTML response.");
      continue;
    }
    const html = new TextDecoder("utf-8", { fatal: false }).decode(fetched.bytes);
    const text = extractReadableText(html);
    const title = extractTitle(html) || finalUrl;
    if (text.length < 40) {
      remember(state.skipped, next.url, "No readable text was found.");
    } else {
      state.included.push({ url: finalUrl, title });
      pages.push({
        url: finalUrl,
        title,
        text,
        links: extractLinks(html, finalUrl),
      });
    }
    if (next.depth < KNOWLEDGE_LIMITS.maxDepth) {
      for (const link of extractLinks(html, finalUrl)) {
        enqueue(state, link, next.depth + 1);
      }
    }
  }

  const done = state.queue.length === 0 || state.included.length >= KNOWLEDGE_LIMITS.maxPages;
  return { state, pages, done };
}

export function crawlProgress(state: CrawlState) {
  return {
    discovered: new Set([...state.visited, ...state.queue.map((q) => q.url)]).size,
    included: state.included.length,
    skipped: state.skipped.length,
    failed: state.failed.length,
    queued: state.queue.length,
    includedLinks: state.included,
    skippedLinks: state.skipped,
    failedLinks: state.failed,
  };
}
