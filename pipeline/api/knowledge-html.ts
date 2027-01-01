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

/** Keep block breaks so a later pass can drop standalone nav lines. */
function stripTagsKeepLines(html: string): string {
  return decodeBasicEntities(
    html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|li|h[1-6]|tr|section|article|header|footer)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

export function extractTitle(html: string): string {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const titleText = match ? stripTags(match[1] ?? "").slice(0, 180) : "";
  if (titleText) return titleText;
  const heading = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  return heading ? stripTags(heading[1] ?? "").slice(0, 180) : "";
}

const SITE_SUFFIX =
  /\s*[|\-]\s*(?:liberty mutual(?: insurance)?|wikipedia|home|official site)\s*$/i;

/** Drop site-name suffixes and reject a leftover single word such as "Mutual". */
export function cleanKnowledgeTitle(title: string, pageUrl = ""): string {
  let clean = String(title ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return titleFromUrlPath(pageUrl);
  for (let i = 0; i < 3; i += 1) clean = clean.replace(SITE_SUFFIX, "").trim();
  const parts = clean.split(/\s*\|\s*/).map((part) => part.trim()).filter(Boolean);
  if (parts.length > 1) {
    const kept = parts.filter((part) => !/^(?:liberty mutual(?: insurance)?|get an? .+ quote|insurance)$/i.test(part));
    clean = (kept[0] && kept[0].split(/\s+/).length >= 2 ? kept[0] : kept.join(" ")) || parts[0] || clean;
  }
  clean = clean.replace(/\s+/g, " ").trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length < 2 || /^(?:mutual|liberty|liberty mutual(?: insurance)?|insurance|home)$/i.test(clean)) {
    const fromUrl = titleFromUrlPath(pageUrl);
    if (fromUrl && fromUrl !== "Home" && fromUrl.split(/\s+/).length >= 2) return fromUrl;
    return words.length >= 2 ? clean : "";
  }
  return clean.slice(0, 120);
}

const NAV_PHRASE = "(?:skip to (?:main )?content|sign in|log in|menu|search this site)";
const NAV_LINE = new RegExp(`^(?:${NAV_PHRASE}(?:[\\s|/·•,.-]+|$))+$`, "i");
const LEADING_NAV_RUN = new RegExp(`^(?:${NAV_PHRASE}\\s+){2,}`, "i");

/** True for a short line that is only navigation or sign-in chrome. */
function isShortNavLine(line: string): boolean {
  const clean = line.replace(/\s+/g, " ").trim().replace(/[.:;!?]+$/g, "");
  if (!clean) return false;
  if (clean.split(/\s+/).length > 8) return false;
  return NAV_LINE.test(clean);
}

export function cleanKnowledgeBody(text: string): string {
  const kept = String(text ?? "")
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((line) => line.replace(LEADING_NAV_RUN, "").trim())
    .filter((line) => line && !isShortNavLine(line));
  return kept
    .join(" ")
    .replace(/[\u2014\u2013]/g, ", ")
    .replace(/\b(?:accept(?: all)? cookies|cookie (?:policy|settings|preferences)|we use cookies|manage cookies|privacy preference center)\b[\s\S]{0,180}?(?:\.|$)/gi, " ")
    .replace(/\b(?:skip to (?:main )?content|search this site)\b/gi, " ")
    .replace(/\b(?:download our (?:mobile )?app|view all coverages|begin your free online quote|start your bundled quote today to see how much you could save|get a quote|check your claim status|track your home claim)\b[^.!?]*[.!?]?/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function titleFromUrlPath(pageUrl: string): string {
  try {
    const path = new URL(pageUrl).pathname.replace(/\/+$/, "");
    if (!path) return "Home";
    const slug = decodeURIComponent(path.split("/").filter(Boolean).pop() ?? "");
    const words = slug.replace(/[-_]+/g, " ").trim();
    if (!words) return "Home";
    return titleCaseSlug(words).slice(0, 120);
  } catch {
    return "";
  }
}

const TITLE_ACRONYMS = new Set(["seo", "crm", "faq", "api", "ai", "llm", "gbp"]);

function titleCaseSlug(slug: string): string {
  return slug
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => (TITLE_ACRONYMS.has(word.toLowerCase()) ? word.toUpperCase() : word.replace(/\b[a-z]/g, (char) => char.toUpperCase())))
    .join(" ");
}

function weakPageTitle(title: string): boolean {
  const clean = title.replace(/\s*\(partial\)\s*$/i, "").trim();
  if (!clean) return true;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length <= 2) return true;
  if (/^(twenty minutes|illustrative only|not as a crm|seo)\b/i.test(clean)) return true;
  if (/^(not|illustrative|twenty)\b/i.test(clean) && words.length <= 4) return true;
  if (/^(pick|choose|select|enter|start)\b/i.test(clean)) return true;
  if (clean.split(",").length >= 4) return true;
  return false;
}

function readableUrlTitle(pageUrl: string): string {
  const pathTitle = titleFromUrlPath(pageUrl);
  if (pathTitle && pathTitle !== "Home" && !weakPageTitle(pathTitle)) return pathTitle;
  try {
    const parts = new URL(pageUrl).pathname.split("/").filter(Boolean).slice(-2);
    const joined = parts
      .map((part) => decodeURIComponent(part).replace(/[-_]+/g, " ").trim())
      .filter(Boolean)
      .join(" ");
    if (!joined) return titleCaseSlug(pathTitle);
    const titled = titleCaseSlug(joined).slice(0, 120);
    if (!weakPageTitle(titled)) return titled;
    return titled;
  } catch {
    return titleCaseSlug(pathTitle);
  }
}

export function distinctPageTitle(
  htmlTitle: string,
  pageUrl: string,
  text: string,
  siteTitle = "",
): string {
  const pathTitle = titleFromUrlPath(pageUrl);
  const heading = (text.split(/(?<=[.!?])\s+/)[0] ?? "").replace(/\s+/g, " ").trim();
  const shortHeading =
    heading && heading.split(/\s+/).length <= 10 && heading.length <= 80
      ? heading.replace(/[.:;]+$/, "")
      : "";
  if (!pathTitle || pathTitle === "Home") return htmlTitle || pathTitle || pageUrl;
  const sharedSiteTitle = Boolean(siteTitle && htmlTitle === siteTitle);
  const htmlHasPath = htmlTitle.toLowerCase().includes(pathTitle.toLowerCase());
  const candidate = !htmlTitle || sharedSiteTitle || !htmlHasPath ? shortHeading || pathTitle : htmlTitle;
  const cleaned = cleanKnowledgeTitle(candidate, pageUrl);
  if (cleaned && !weakPageTitle(cleaned)) return cleaned;
  if (weakPageTitle(candidate)) {
    const urlTitle = readableUrlTitle(pageUrl);
    if (urlTitle && urlTitle !== "Home") return urlTitle;
    return pathTitle;
  }
  return candidate;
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
  region = region.replace(
    /<[^>]+\b(?:id|class)\s*=\s*["'][^"']*(?:cookie|consent|newsletter|social-share)[^"']*["'][^>]*>[\s\S]*?<\/[^>]+>/gi,
    " ",
  );
  region = stripChromeBlocks(region);
  region = region
    .replace(/<\/h[1-6]>/gi, ".\n")
    .replace(/<\/p>/gi, ".\n")
    .replace(/<br\s*\/?>/gi, ".\n")
    .replace(/<\/li>/gi, ".\n");
  return cleanKnowledgeBody(stripTagsKeepLines(region).replace(/[^\S\n]+([,.;:!?])/g, "$1")).slice(0, 40_000);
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

export function stripMarkup(text: string): string {
  return decodeBasicEntities(
    text
      .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
      .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, "$1")
      .replace(/\{\{[^}]+\}\}/g, " ")
      .replace(/\[\s*edit\s*\]/gi, " ")
      .replace(/\[\s*\d+\s*\]/g, " ")
      .replace(/\{(?:[^{}]|"[^"]*"){0,1200}\}/g, (block) =>
        /"[A-Za-z0-9_]+"\s*:/.test(block) ? " " : block,
      )
      .replace(/'{2,}/g, "")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

export function isCommunityOrUtilityUrl(url: string, title = ""): boolean {
  let path = "";
  let host = "";
  try {
    const parsed = new URL(url);
    path = decodeURIComponent(parsed.pathname).toLowerCase();
    host = parsed.hostname.toLowerCase();
  } catch {
    return true;
  }
  const hay = `${path} ${title}`.toLowerCase();
  if (/(^|\/)(talk|user|user_talk|wikipedia|wikipedia_talk|portal|special|file|category|template|help|draft|module|mediawiki)[:/]/i.test(path)) {
    return true;
  }
  if (host.endsWith("wikipedia.org") && /\/wiki\/(talk|user|wikipedia|portal|special|file|category|template|help|draft):/i.test(path)) {
    return true;
  }
  if (/\b(talk page|user page|community portal|coordinate)\b/.test(hay)) return true;
  if (/\/wiki\/[^/]*coordinates?\b/i.test(path) || /\bcoordinates?\b/.test(title.toLowerCase())) return true;
  if (/\(disambiguation\)/i.test(path) || /\(disambiguation\)/i.test(title)) return true;
  return false;
}

export function extractMetaDescription(html: string): string {
  const match = html.match(/<meta\b[^>]*\bname\s*=\s*["']description["'][^>]*>/i)
    ?? html.match(/<meta\b[^>]*\bcontent\s*=\s*["'][^"']+["'][^>]*\bname\s*=\s*["']description["'][^>]*>/i);
  if (!match) return "";
  const content = match[0].match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  return stripMarkup(content?.[1] ?? content?.[2] ?? "").slice(0, 500);
}

export function extractJsonLdText(html: string): string {
  const blocks = [...html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  const parts: string[] = [];
  const walk = (value: unknown) => {
    if (!value) return;
    if (typeof value === "string") {
      if (value.trim().length >= 24) parts.push(value.trim());
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (typeof value === "object") {
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        if (/^(name|headline|description|text|articleBody|abstract)$/i.test(key)) walk(item);
        else if (typeof item === "object") walk(item);
      }
    }
  };
  for (const block of blocks) {
    try {
      walk(JSON.parse(block[1] ?? ""));
    } catch {
      /* ignore invalid JSON-LD */
    }
  }
  return stripMarkup(parts.join(". ")).slice(0, 4000);
}

export function extractEmbeddedJsonText(html: string): string {
  const parts: string[] = [];
  const next = html.match(/<script\b[^>]*id\s*=\s*["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  const blobs = [
    next?.[1],
    ...[...html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]),
  ];
  const walk = (value: unknown, depth: number) => {
    if (depth > 6 || value == null) return;
    if (typeof value === "string") {
      if (value.length >= 40 && /\s/.test(value) && /[A-Za-z]{3,}/.test(value)) parts.push(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 40)) walk(item, depth + 1);
      return;
    }
    if (typeof value === "object") {
      for (const item of Object.values(value as Record<string, unknown>).slice(0, 40)) walk(item, depth + 1);
    }
  };
  for (const blob of blobs) {
    if (!blob) continue;
    try {
      walk(JSON.parse(blob), 0);
    } catch {
      /* ignore */
    }
  }
  const noscript = [...html.matchAll(/<noscript\b[^>]*>([\s\S]*?)<\/noscript>/gi)]
    .map((m) => stripMarkup(m[1] ?? ""))
    .filter((text) => text.length >= 40);
  return stripMarkup([...parts, ...noscript].join(". ")).slice(0, 12_000);
}

export function extractScriptSrcs(html: string, baseUrl: string): string[] {
  const srcs: string[] = [];
  const re = /<script\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const raw = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (!raw) continue;
    try {
      srcs.push(new URL(raw, baseUrl).href);
    } catch {
      /* ignore */
    }
  }
  return srcs;
}

export function looksClientRendered(html: string, readableText: string): boolean {
  if (readableText.length >= 80) return false;
  if (/id\s*=\s*["'](?:root|app|__next|___gatsby|__nuxt)["']/i.test(html)) return true;
  const body = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? html;
  const bodyText = stripMarkup(body.replace(/<script\b[\s\S]*?<\/script>/gi, " "));
  return bodyText.length < 40 && /<script\b/i.test(html);
}
