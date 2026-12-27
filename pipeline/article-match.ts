import { matchTokens } from "./claims.js";
import { digitizeNumbers } from "./numbers.js";

const SALIENCE_STOP = new Set([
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
  "location",
  "where",
  "they",
  "them",
  "their",
  "there",
  "states",
  "united",
  "president",
  "became",
  "contains",
  "treat",
  "used",
  "first",
  "over",
  "about",
  "also",
  "into",
  "from",
  "with",
  "that",
  "this",
  "were",
  "was",
  "are",
  "the",
  "and",
  "for",
]);

export function normalizeMatchHaystack(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function yearsInText(text: string): string[] {
  return [...new Set(digitizeNumbers(text).match(/\b(?:19|20)\d{2}\b/g) ?? [])];
}

/** Inclusive year ranges such as "from 1989 to 1993" or "1989-1993". */
export function yearRangesInText(text: string): Array<{ start: number; end: number }> {
  const digitized = digitizeNumbers(text);
  const ranges: Array<{ start: number; end: number }> = [];
  const rx =
    /\b((?:19|20)\d{2})\s*(?:-|\u2013|\u2014|to|until|through)\s*((?:19|20)\d{2})\b/gi;
  for (const match of digitized.matchAll(rx)) {
    const start = Number(match[1]);
    const end = Number(match[2]);
    if (Number.isFinite(start) && Number.isFinite(end)) {
      ranges.push({ start: Math.min(start, end), end: Math.max(start, end) });
    }
  }
  return ranges;
}

export function claimYearFitsArticle(claimText: string, articleText: string): boolean | null {
  const claimYears = yearsInText(claimText).map(Number);
  if (claimYears.length === 0) return null;
  const ranges = yearRangesInText(articleText);
  const articleYears = yearsInText(articleText).map(Number);
  if (ranges.length === 0 && articleYears.length === 0) return null;
  return claimYears.some((year) => {
    if (articleYears.includes(year)) return true;
    return ranges.some((range) => year >= range.start && year <= range.end);
  });
}

export function salienceTokensFromClaim(claimText: string): string[] {
  const digitized = digitizeNumbers(claimText);
  const tokens = matchTokens(digitized).filter((t) => {
    if (t.length <= 2 || /^\d{7,}$/.test(t)) return false;
    if (SALIENCE_STOP.has(t)) return false;
    // matchTokens stems "contains" → "contain"; keep the stop list in sync.
    if (SALIENCE_STOP.has(`${t}s`) || SALIENCE_STOP.has(`${t}es`)) return false;
    return true;
  });
  for (const scale of ["trillion", "billion", "million", "thousand"] as const) {
    if (digitized.toLowerCase().includes(scale) && !tokens.includes(scale)) {
      tokens.push(scale);
    }
  }
  return [...new Set(tokens)];
}

export function phraseInHaystack(phrase: string, haystack: string): boolean {
  const norm = normalizeMatchHaystack(haystack);
  const parts = phrase
    .toLowerCase()
    .replace(/^the\s+/, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((p) => p.length > 1);
  if (parts.length === 0) return false;
  return parts.every((part) => norm.includes(part));
}

function tokenStem(token: string): string {
  const t = token.toLowerCase();
  if (t.length > 4 && t.endsWith("s")) return t.slice(0, -1);
  return t;
}

export function titleMatchesEntityPhrase(title: string, entityPhrase: string): boolean {
  if (phraseInHaystack(entityPhrase, title)) return true;
  const parts = entityPhrase
    .toLowerCase()
    .replace(/^the\s+/, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((p) => p.length > 2);
  const hay = normalizeMatchHaystack(title);
  if (parts.length === 1) {
    const stem = tokenStem(parts[0]!);
    return hay.includes(parts[0]!) || (stem.length > 3 && hay.includes(stem));
  }
  return false;
}

/** Fraction of salient claim tokens present in haystack (0-1). */
export function claimTokenOverlap(claimText: string, haystack: string): number {
  const tokens = salienceTokensFromClaim(claimText);
  if (tokens.length === 0) return 0;
  const norm = normalizeMatchHaystack(haystack);
  const hits = tokens.filter((t) => norm.includes(t));
  return hits.length / tokens.length;
}

function titleExtraTokens(entityPhrase: string, title: string, claimText: string): string[] {
  const claimNorm = new Set(salienceTokensFromClaim(claimText));
  const entityParts = new Set(
    entityPhrase
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((p) => p.length > 1),
  );
  const titleParts = (title.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter(
    (p) => !entityParts.has(p) && !claimNorm.has(p),
  );
  return titleParts;
}

const NARROW_TOPIC_WORDS =
  /\b(?:campaign|election|dissolution|incident|presidency|ministry|cabinet|government|scandal|affair|meme|hoax|gaffe|controversy|attempt|assassination|list|vomiting|protocol|treaty|accord|agreement)\b/i;

export function narrowArticlePenalty(entityPhrase: string, title: string, claimText: string): number {
  let penalty = 0;
  const extra = titleExtraTokens(entityPhrase, title, claimText);
  for (const token of extra) {
    if (NARROW_TOPIC_WORDS.test(token)) penalty += 12;
  }
  const entityNorm = normalizeMatchHaystack(entityPhrase);
  const titleNorm = normalizeMatchHaystack(title);
  if (titleNorm.length > entityNorm.length + 12 && !titleNorm.startsWith(entityNorm)) {
    penalty += Math.min(15, (titleNorm.length - entityNorm.length) / 8);
  }
  if (/^presidency of\b/i.test(title.trim()) && !/\bpresidency of\b/i.test(claimText.toLowerCase())) {
    penalty += /\bpresiden/.test(claimText.toLowerCase()) ? 5 : 14;
  }
  if (/^list of\b/i.test(title.trim()) && !/\blist of\b/i.test(claimText.toLowerCase())) {
    penalty += 40;
  }
  return penalty;
}

/** True when spoken entity is shorter than article title and years in claim conflict with intro. */
export function nameVariantYearConflict(
  entityPhrase: string,
  articleTitle: string,
  introText: string,
  claimText: string,
): boolean {
  const entityParts = entityPhrase
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const titleParts = articleTitle
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (entityParts.length < 2 || titleParts.length <= entityParts.length) return false;
  const entitySet = new Set(entityParts);
  const extraInTitle = titleParts.filter((p) => !entitySet.has(p) && p.length > 1);
  if (extraInTitle.length === 0) return false;
  const claimYears = yearsInText(claimText);
  if (claimYears.length === 0) return false;
  const articleYears = yearsInText(`${articleTitle} ${introText}`);
  if (articleYears.length === 0) return false;
  const claimYearSet = new Set(claimYears);
  const overlaps = articleYears.some((y) => claimYearSet.has(y));
  if (overlaps) return false;
  const articleMin = Math.min(...articleYears.map(Number));
  const articleMax = Math.max(...articleYears.map(Number));
  const claimInRange = claimYears.some((y) => {
    const n = Number(y);
    return n >= articleMin - 1 && n <= articleMax + 1;
  });
  return !claimInRange;
}

export function scoreArticleForClaim(
  title: string,
  bodyText: string,
  claimText: string,
  entityPhrase: string,
): number {
  const hay = `${title} ${bodyText}`;
  let score = claimTokenOverlap(claimText, hay) * 100;
  const claimYears = yearsInText(claimText);
  const hayYears = yearsInText(hay);
  if (claimYears.length > 0 && hayYears.length > 0) {
    const shared = claimYears.filter((y) => hayYears.includes(y)).length;
    score += shared * 18;
    if (shared === 0) score -= 22;
  }
  if (titleMatchesEntityPhrase(title, entityPhrase)) score += 28;
  else if (phraseInHaystack(entityPhrase, hay)) score += 12;
  const yearFit = claimYearFitsArticle(claimText, hay);
  if (yearFit === true) score += 16;
  if (yearFit === false) score -= 18;
  score -= narrowArticlePenalty(entityPhrase, title, claimText);
  // Year mismatch ranks candidates; it must not discard the only main article.
  if (nameVariantYearConflict(entityPhrase, title, bodyText, claimText)) score -= 24;
  if (/\bmay refer to:\b/i.test(bodyText)) score -= 60;
  return score;
}

export function episodeTitleWithoutClaimContext(title: string, claimText: string): boolean {
  const episodeRx =
    /\b(?:incident|scandal|affair|meme|hoax|gaffe|controversy|attempt|assassination|vomiting)\b/i;
  if (!episodeRx.test(title)) return false;
  const normClaim = normalizeMatchHaystack(claimText);
  const words = title.toLowerCase().match(/[\p{L}]{4,}/gu) ?? [];
  return words.some((w) => episodeRx.test(w) && !normClaim.includes(w));
}

/** Minimum article score to cite; below this we emit no fact. */
export const MIN_ARTICLE_MATCH_SCORE = 18;

/** Minimum sentence overlap to show a fact. */
export const MIN_SENTENCE_CLAIM_OVERLAP = 0.06;