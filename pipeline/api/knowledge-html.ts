/** HTML, robots.txt, and sitemap helpers for same-site website import. */

const SKIP_EXT =
  /\.(?:pdf|zip|gz|tgz|rar|7z|png|jpe?g|gif|webp|svg|ico|mp[34]|wav|ogg|webm|mov|avi|css|js|mjs|map|woff2?|ttf|eot|xml|json|rss|atom)(?:$|\?)/i;

export function decodeBasicEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&rarr;|&larr;|&uarr;|&darr;/gi, " ")
    .replace(/&mdash;|&ndash;/gi, ", ")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCharCode(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => {
      const code = Number.parseInt(n, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : "";
    });
}

export function stripTags(html: string): string {
  return decodeBasicEntities(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

export function extractTitle(html: string): string {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? stripTags(match[1] ?? "").slice(0, 180) : "";
}

function preferredRegion(html: string): string {
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  if (main?.[1] && stripTags(main[1]).length > 80) return main[1];
  const article = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  if (article?.[1] && stripTags(article[1]).length > 80) return article[1];
  const roleMain = html.match(/<[^>]+\brole\s*=\s*["']main["'][^>]*>([\s\S]*?)<\/[^>]+>/i);
  if (roleMain?.[1] && stripTags(roleMain[1]).length > 80) return roleMain[1];
  const body = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  return body?.[1] ?? html;
}

const CHROME_TOKENS = new Set([
  "menu",
  "nav",
  "navbar",
  "navigation",
  "sidebar",
  "footer",
  "header",
  "nosearch",
  "searchmenu",
  "submenu",
  "mainmenu",
]);

function looksLikeChrome(attrs: string): boolean {
  if (/\brole\s*=\s*["']?(?:navigation|banner|contentinfo|search)["']?/i.test(attrs)) return true;
  const cls = attrs.match(/\b(?:class|id)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  const value = (cls?.[1] ?? cls?.[2] ?? cls?.[3] ?? "").toLowerCase();
  return value.split(/[^a-z0-9]+/).some((token) => {
    if (!token) return false;
    if (CHROME_TOKENS.has(token)) return true;
    return token.endsWith("menu") || token.endsWith("sidebar") || token.endsWith("navbar");
  });
}

/** Drop navigation and chrome blocks that would otherwise drown page text. */
export function stripChromeBlocks(html: string): string {
  const tagRe = /<\/?([a-z0-9]+)\b([^>]*)>/gi;
  let out = "";
  let last = 0;
  let skipDepth = 0;
  let skipTag = "";
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(html))) {
    const full = match[0];
    const tag = (match[1] ?? "").toLowerCase();
    const attrs = match[2] ?? "";
    const closing = full.startsWith("</");
    if (skipDepth > 0) {
      if (tag === skipTag) skipDepth += closing ? -1 : 1;
      if (skipDepth === 0) skipTag = "";
      last = match.index + full.length;
      continue;
    }
    out += html.slice(last, match.index);
    last = match.index + full.length;
    if (!closing && looksLikeChrome(attrs) && /^(?:div|section|header|footer|nav|aside|form|ul)$/.test(tag)) {
      skipDepth = 1;
      skipTag = tag;
      out += " ";
      continue;
    }
    out += full;
  }
  out += html.slice(last);
  return out;
}

export function extractReadableText(html: string): string {
  let region = preferredRegion(html);
  region = region
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, " ")
    .replace(/<(nav|footer|header|aside|form)\b[\s\S]*?<\/\1>/gi, " ");
  region = stripChromeBlocks(region);
  region = region
    .replace(/<\/h[1-6]>/gi, ". ")
    .replace(/<\/p>/gi, ". ")
    .replace(/<br\s*\/?>/gi, ". ")
    .replace(/<\/li>/gi, ". ");
  return stripTags(region).replace(/\s+([,.;:!?])/g, "$1").slice(0, 40_000);
}

export function extractLinks(html: string, baseUrl: string): string[] {
  const hrefs: string[] = [];
  const re = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const raw = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (!raw || raw.startsWith("#") || raw.startsWith("mailto:") || raw.startsWith("javascript:")) {
      continue;
    }
    try {
      hrefs.push(new URL(raw, baseUrl).href);
    } catch {
      /* ignore bad href */
    }
  }
  return hrefs;
}

export function sameSiteHost(a: string, b: string): boolean {
  const left = a.replace(/^www\./i, "").toLowerCase();
  const right = b.replace(/^www\./i, "").toLowerCase();
  return left === right;
}

export function normalizeCrawlUrl(raw: string, base?: string): string | null {
  try {
    const url = base ? new URL(raw, base) : new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.hash = "";
    url.hostname = url.hostname.toLowerCase();
    if (
      (url.protocol === "http:" && url.port === "80") ||
      (url.protocol === "https:" && url.port === "443")
    ) {
      url.port = "";
    }
    const drop = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid"];
    for (const key of drop) url.searchParams.delete(key);
    let path = url.pathname || "/";
    if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
    url.pathname = path;
    return url.href;
  } catch {
    return null;
  }
}

export function shouldSkipUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return SKIP_EXT.test(parsed.pathname);
  } catch {
    return true;
  }
}

export interface RobotsRules {
  disallow: string[];
  allow: string[];
  sitemaps: string[];
}

export function parseRobotsTxt(text: string): RobotsRules {
  const lines = text.split(/\r?\n/);
  const groups: { agents: string[]; allow: string[]; disallow: string[] }[] = [];
  let current: { agents: string[]; allow: string[]; disallow: string[] } | null = null;
  const sitemaps: string[] = [];
  for (const raw of lines) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key === "sitemap") {
      if (value) sitemaps.push(value);
      continue;
    }
    if (key === "user-agent") {
      if (!current || current.allow.length || current.disallow.length) {
        current = { agents: [value.toLowerCase()], allow: [], disallow: [] };
        groups.push(current);
      } else {
        current.agents.push(value.toLowerCase());
      }
      continue;
    }
    if (!current) continue;
    if (key === "disallow") current.disallow.push(value);
    if (key === "allow") current.allow.push(value);
  }
  const applicable = groups.filter(
    (g) => g.agents.includes("*") || g.agents.some((a) => a.includes("cntxt")),
  );
  const chosen = applicable.length ? applicable : groups.filter((g) => g.agents.includes("*"));
  return {
    allow: chosen.flatMap((g) => g.allow).filter(Boolean),
    disallow: chosen.flatMap((g) => g.disallow).filter((v) => v !== ""),
    sitemaps,
  };
}

function pathMatches(pathname: string, rule: string): boolean {
  if (!rule) return false;
  if (rule === "/") return true;
  return pathname.startsWith(rule);
}

export function robotsAllows(url: string, rules: RobotsRules | null): boolean {
  if (!rules) return true;
  let pathname = "/";
  try {
    pathname = new URL(url).pathname || "/";
  } catch {
    return false;
  }
  let bestAllow = -1;
  let bestDisallow = -1;
  for (const rule of rules.allow) {
    if (pathMatches(pathname, rule)) bestAllow = Math.max(bestAllow, rule.length);
  }
  for (const rule of rules.disallow) {
    if (pathMatches(pathname, rule)) bestDisallow = Math.max(bestDisallow, rule.length);
  }
  if (bestDisallow < 0) return true;
  return bestAllow >= bestDisallow;
}

export function extractSitemapLocs(xml: string): string[] {
  const locs: string[] = [];
  const re = /<loc>\s*([^<]+)\s*<\/loc>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml))) {
    const loc = decodeBasicEntities(match[1] ?? "").trim();
    if (loc) locs.push(loc);
  }
  return locs;
}

export function isSitemapIndex(xml: string): boolean {
  return /<sitemapindex[\s>]/i.test(xml);
}
