/** Fallbacks for client-rendered pages: embedded data, same-site bundles, optional extract API. */

import {
  extractEmbeddedJsonText,
  extractJsonLdText,
  extractMetaDescription,
  extractScriptSrcs,
  sameSiteHost,
  stripMarkup,
} from "./knowledge-html.js";
import { KNOWLEDGE_LIMITS } from "./knowledge-limits.js";
import { assertPublicHostname, parsePublicHttpUrl, type HostResolver } from "./knowledge-ssrf.js";

export interface SpaExtractResult {
  text: string;
  title?: string;
  partial: boolean;
  shared?: boolean;
  links: string[];
}

export function knowledgeTextFingerprint(text: string): string {
  const clean = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i += 1) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${clean.length}:${(hash >>> 0).toString(16)}`;
}

/** Map a page path to the lazy chunk named in the site's route table. */
export function routeChunkForPath(pageUrl: string, js: string): string[] {
  let path = "/";
  try {
    path = new URL(pageUrl).pathname.replace(/\/$/, "") || "/";
  } catch {
    return [];
  }
  const lazy = new Map<string, string>();
  const lazyRe =
    /([A-Za-z_$][\w$]*)\s*=\s*[\w.]+\.lazy\(\(\)\s*=>\s*[\w.]+\(\(\)\s*=>\s*import\(["']\.\/([^"']+\.js)["']/g;
  let match: RegExpExecArray | null;
  while ((match = lazyRe.exec(js))) {
    if (match[1] && match[2]) lazy.set(match[1], match[2]);
  }
  const found: string[] = [];
  const routeRe = /path:\s*["']([^"']+)["']\s*,\s*component:\s*([A-Za-z_$][\w$]*)/g;
  while ((match = routeRe.exec(js))) {
    const route = (match[1] ?? "").replace(/\/$/, "") || "/";
    if (route !== path) continue;
    const file = lazy.get(match[2] ?? "");
    if (file) found.push(file.startsWith("assets/") ? file : `assets/${file.replace(/^\.\//, "")}`);
  }
  return found;
}

const CSSISH = /(?:^|\s)(?:[a-z0-9_-]+:)?(?:flex|grid|px-|py-|text-|bg-|border|rounded|hover:|focus:|md:|lg:)/i;

function looksLikeCopy(value: string): boolean {
  const text = value.replace(/\\n/g, " ").replace(/\\"/g, '"').trim();
  if (text.length < 42 || text.length > 420) return false;
  if (!/\s/.test(text)) return false;
  if (CSSISH.test(text) && !/[.?!]/.test(text)) return false;
  const classTokens = text.split(/\s+/).filter((word) => /[-_:[\]#]/.test(word) || /^(?:sm|md|lg|xl):/.test(word));
  if (classTokens.length >= 4 && classTokens.length / text.split(/\s+/).length > 0.45) return false;
  if (/^M[\d.,\s-]+[a-zA-Z]/.test(text)) return false;
  if (/https?:\/\//i.test(text) && text.split(/\s+/).length < 6) return false;
  if (/[{};=<>]|function\s*\(|=>/.test(text)) return false;
  const letters = (text.match(/[A-Za-z]/g) ?? []).length;
  if (letters < 28) return false;
  const words = text.split(/\s+/).filter((w) => /[A-Za-z]{2,}/.test(w));
  return words.length >= 7;
}

export function extractReadableCopyFromJs(js: string): { text: string; links: string[] } {
  const seen = new Set<string>();
  const parts: string[] = [];
  const re = /(["'`])((?:\\.|(?!\1)[\s\S]){20,420})\1/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(js))) {
    const raw = (match[2] ?? "").replace(/\\n/g, " ").replace(/\\'/g, "'").replace(/\\"/g, '"');
    if (!looksLikeCopy(raw)) continue;
    const key = raw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(raw.trim());
    if (parts.join(" ").length > 12_000) break;
  }
  const links: string[] = [];
  const hrefRe = /(?:href|path|to)\s*[:=]\s*["'](\/[^"'#?\s]{1,120})["']/gi;
  while ((match = hrefRe.exec(js))) {
    if (match[1]) links.push(match[1]);
  }
  return { text: stripMarkup(parts.join(". ")).slice(0, 12_000), links };
}

export function routeChunkHints(pageUrl: string, js: string): string[] {
  const mapped = routeChunkForPath(pageUrl, js);
  if (mapped.length) return mapped.slice(0, 3);
  let path = "/";
  try {
    path = new URL(pageUrl).pathname.replace(/\/$/, "") || "/";
  } catch {
    return [];
  }
  const slug = path === "/" ? "" : path.split("/").filter(Boolean).pop() ?? "";
  const token = (slug || "home").replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  const exact: string[] = [];
  const fallback: string[] = [];
  const assetRe = /["']((?:\.\/|\/)?assets\/[^"']+\.js)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = assetRe.exec(js))) {
    const asset = match[1] ?? "";
    const file = (asset.split("/").pop() ?? "").toLowerCase();
    if (token && file.includes(token.slice(0, 18))) exact.push(asset);
    else if (token === "services" && file.startsWith("service-guide")) fallback.push(asset);
    else if (path.endsWith("/success") && file.includes("success")) fallback.push(asset);
    else if (path.startsWith("/blog/") && file.startsWith("notearticle")) fallback.push(asset);
  }
  return (exact.length ? exact : fallback).slice(0, 3);
}

function metadataOnly(html: string): string {
  return stripMarkup([extractMetaDescription(html), extractJsonLdText(html)].filter(Boolean).join(". "));
}

export function extractEmbeddedAppText(html: string): string {
  return stripMarkup(
    [extractEmbeddedJsonText(html), extractJsonLdText(html), extractMetaDescription(html)]
      .filter(Boolean)
      .join(". "),
  );
}

async function fetchSameSiteScript(
  scriptUrl: string,
  pageHost: string,
  deps: { fetchImpl: typeof fetch; resolveHost: HostResolver },
): Promise<string> {
  const parsed = parsePublicHttpUrl(scriptUrl);
  if ("error" in parsed) return "";
  if (!sameSiteHost(parsed.hostname, pageHost)) return "";
  const hostCheck = await assertPublicHostname(parsed.hostname, deps.resolveHost);
  if (!hostCheck.ok) return "";
  let current = parsed.href;
  for (let hop = 0; hop <= KNOWLEDGE_LIMITS.maxRedirects; hop += 1) {
    const step = parsePublicHttpUrl(current);
    if ("error" in step) return "";
    if (!sameSiteHost(step.hostname, pageHost)) return "";
    const hostCheck = await assertPublicHostname(step.hostname, deps.resolveHost);
    if (!hostCheck.ok) return "";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), KNOWLEDGE_LIMITS.fetchTimeoutMs);
    try {
      const response = await deps.fetchImpl(step.href, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { accept: "application/javascript,text/javascript,*/*", "user-agent": KNOWLEDGE_LIMITS.crawlUserAgent },
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) return "";
        current = new URL(location, step.href).href;
        continue;
      }
      if (!response.ok) return "";
      const buf = new Uint8Array(await response.arrayBuffer());
      const sliced = buf.byteLength > KNOWLEDGE_LIMITS.maxScriptBytes ? buf.subarray(0, KNOWLEDGE_LIMITS.maxScriptBytes) : buf;
      return new TextDecoder("utf-8", { fatal: false }).decode(sliced);
    } catch {
      return "";
    } finally {
      clearTimeout(timer);
    }
  }
  return "";
}

export async function extractClientRenderedPage(
  html: string,
  pageUrl: string,
  deps: {
    fetchImpl: typeof fetch;
    resolveHost: HostResolver;
    tavilyApiKey?: string;
  },
): Promise<SpaExtractResult> {
  const embedded = extractEmbeddedJsonText(html);
  if (embedded.length >= 400) {
    return { text: embedded, partial: false, links: [] };
  }

  let host = "";
  try {
    host = new URL(pageUrl).hostname;
  } catch {
    return { text: "", partial: false, links: [] };
  }

  const scriptUrls = extractScriptSrcs(html, pageUrl)
    .filter((src) => {
      try {
        return sameSiteHost(new URL(src).hostname, host);
      } catch {
        return false;
      }
    })
    .slice(0, KNOWLEDGE_LIMITS.maxScriptsPerPage);

  const bundles: string[] = [];
  const links: string[] = [];
  for (const src of scriptUrls) {
    const js = await fetchSameSiteScript(src, host, deps);
    if (js) bundles.push(js);
  }
  const hintUrls: string[] = [];
  for (const js of bundles) {
    for (const hint of routeChunkHints(pageUrl, js)) {
      try {
        const rooted = hint.startsWith("assets/") ? `/${hint}` : hint;
        hintUrls.push(new URL(rooted, pageUrl).href);
      } catch {
        /* ignore */
      }
    }
  }
  for (const src of hintUrls.slice(0, 3)) {
    if (scriptUrls.includes(src)) continue;
    const js = await fetchSameSiteScript(src, host, deps);
    if (js) bundles.push(js);
  }

  const routeParts: string[] = [];
  const mainParts: string[] = [];
  bundles.forEach((js, index) => {
    const extracted = extractReadableCopyFromJs(js);
    links.push(...extracted.links);
    if (!extracted.text) return;
    if (index >= scriptUrls.length) routeParts.push(extracted.text);
    else mainParts.push(extracted.text);
  });
  const routeText = routeParts.join(". ");
  const mainText = mainParts.join(". ");
  const usedRoute = routeText.length >= 80;
  const preferred = usedRoute ? routeParts : [...routeParts, ...mainParts];
  const bundled = stripMarkup([embedded, preferred.join(". ")].filter(Boolean).join(". ")).slice(0, 12_000);
  const thin = bundled.length < 280;
  const shared = !usedRoute && mainText.length >= 80;

  if (usedRoute && !thin) {
    return { text: bundled, partial: false, links };
  }

  if (deps.tavilyApiKey && (thin || shared || !usedRoute)) {
    const extracted = await extractPublicPageText(pageUrl, deps);
    if (
      extracted.length >= 80 &&
      knowledgeTextFingerprint(extracted) !== knowledgeTextFingerprint(bundled)
    ) {
      return { text: extracted, partial: false, links };
    }
  }

  if (usedRoute) {
    return { text: bundled, partial: thin, links };
  }
  if (shared) {
    return { text: bundled, partial: true, shared: true, links };
  }

  const meta = metadataOnly(html);
  if (meta.length >= 40) {
    return { text: meta, partial: true, links };
  }
  return { text: bundled || embedded, partial: Boolean(bundled || embedded), links };
}

export async function extractPublicPageText(
  pageUrl: string,
  deps: { fetchImpl: typeof fetch; resolveHost: HostResolver; tavilyApiKey?: string },
): Promise<string> {
  if (!deps.tavilyApiKey) return "";
  return extractWithTavily(pageUrl, deps);
}

async function extractWithTavily(
  pageUrl: string,
  deps: { fetchImpl: typeof fetch; resolveHost: HostResolver; tavilyApiKey?: string },
): Promise<string> {
  const parsed = parsePublicHttpUrl(pageUrl);
  if ("error" in parsed) return "";
  const hostCheck = await assertPublicHostname(parsed.hostname, deps.resolveHost);
  if (!hostCheck.ok) return "";
  try {
    const response = await deps.fetchImpl("https://api.tavily.com/extract", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${deps.tavilyApiKey}`,
      },
      body: JSON.stringify({
        urls: parsed.href,
        extract_depth: "advanced",
        format: "text",
      }),
    });
    if (!response.ok) return "";
    const body = (await response.json()) as { results?: { raw_content?: string; url?: string }[] };
    const text = stripMarkup(body.results?.[0]?.raw_content ?? "");
    return text.slice(0, 12_000);
  } catch {
    return "";
  }
}
