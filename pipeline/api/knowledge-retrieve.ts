import type { Fact } from "../types.js";
import { cleanKnowledgeBody, cleanKnowledgeTitle, isCommunityOrUtilityUrl, stripMarkup } from "./knowledge-html.js";
import { KNOWLEDGE_LIMITS, KNOWLEDGE_PDF_CITATION_HOST } from "./knowledge-limits.js";

export interface KnowledgeChunkRow {
  id: string;
  source_id: string;
  knowledge_base_id: string;
  text: string;
  url: string | null;
  title: string | null;
  page_number: number | null;
  source_kind?: string | null;
  source_title?: string | null;
  filename?: string | null;
}

const STOP = new Set([
  "the", "and", "for", "that", "with", "this", "from", "your", "have", "was", "were",
  "are", "but", "not", "you", "they", "their", "about", "into", "than", "then", "what",
  "when", "where", "which", "will", "would", "could", "should", "tell", "me", "history",
  "how", "much", "does", "did", "per", "many", "any", "can",
  "a", "an", "of", "to", "in", "on", "at", "by", "or", "as", "is", "it", "be", "we", "our",
]);

const UNITS = new Set([
  "kilometre", "kilometres", "kilometer", "kilometers", "second", "seconds",
  "metre", "metres", "meter", "meters", "percent", "mile", "miles",
  "hour", "hours", "minute", "minutes", "km",
]);

const PRICE_WORDS = new Set(["cost", "price", "pricing", "fee", "fees", "month", "monthly"]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));
}

export function contentTokens(text: string): string[] {
  return tokenize(text).filter((token) => (!/^\d+$/.test(token) || token.length >= 3) && !UNITS.has(token));
}

export function cleanKnowledgeSnippet(text: string): string {
  return cleanKnowledgeBody(
    stripMarkup(text)
      .replace(/\[\s*citation needed\s*\]/gi, " ")
      .replace(/\?\./g, "?")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

function focusCovered(tokens: string[], present: (token: string) => boolean): boolean {
  const distinctive = tokens.filter((token) => !weakQueryToken(token));
  if (!distinctive.length) return true;
  const hits = distinctive.filter((token) => present(token)).length;
  // Spoken lines include extra words such as "overnight" or "morning".
  // Require most of the distinctive words, not every one.
  if (distinctive.length <= 2) return hits >= 1;
  return hits >= 2 && hits >= Math.ceil(distinctive.length * 0.5);
}

function looksLikeProse(sentence: string): boolean {
  const clean = sentence.trim();
  if (clean.length < 24) return false;
  if (/[{}]/.test(clean)) return false;
  if (/\bmay refer to\b/i.test(clean)) return false;
  if (/[×*]/.test(clean) && !/\b(is|are|costs?)\b/i.test(clean)) return false;
  const commas = (clean.match(/,/g) ?? []).length;
  const words = clean.split(/\s+/).filter(Boolean);
  if (commas >= 4) return false;
  if (commas >= 3 && commas / Math.max(words.length, 1) > 0.22 && !/\b(is|are|was|were|has|have|costs?|includes?|covers?|lasts?)\b/i.test(clean)) {
    return false;
  }
  if (!/[.!?]["')\]]?$/.test(clean) && words.length < 8) return false;
  if (!/[.!?]["')\]]?$/.test(clean) && !/\b(is|are|was|were|has|have|costs?|includes?|covers?|lasts?|answers?|books?)\b/i.test(clean)) {
    return false;
  }
  return /[A-Za-z]{3,}/.test(clean);
}

function isQuestionSentence(sentence: string): boolean {
  const clean = sentence.trim();
  if (/\?["')\]]?$/.test(clean)) return true;
  return /^(how|what|when|where|why|who|which|is|are|do|does|did|can|could|should|will)\b/i.test(clean);
}

function looksLikeNavList(sentence: string): boolean {
  const clean = sentence.trim();
  if (/\bview less\b|\bmore about\b/i.test(clean)) return true;
  if (/\b\d+\s+min\b/i.test(clean) && /\b(?:insurance|coverage|car|home)\b/i.test(clean)) return true;
  const titles = clean.match(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,4}\b/g) ?? [];
  return titles.length >= 4 && !/[.!?]$/.test(clean);
}

function looksLikeAnswer(sentence: string): boolean {
  const clean = sentence.trim();
  if (!clean || isQuestionSentence(clean) || looksLikeNavList(clean)) return false;
  if (looksLikeProse(clean)) return true;
  if (clean.length < 8) return false;
  if (/\b(?:\d+|four|five|ten|twenty)\s+(?:minutes?|hours?|days?|weeks?|months?|years?)\b/i.test(clean)) return true;
  if (hasPrice(clean)) return true;
  if (/\b\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\b/i.test(clean)) return true;
  return false;
}

function asksPrice(query: string): boolean {
  return /\b(cost|price|pricing|fee|how much|per month|monthly)\b/i.test(query);
}

function hasPrice(text: string): boolean {
  return /(?:\$|usd|eur|gbp)\s?\d|\d+\s?(?:dollars|usd)|a month|per month|\/mo\b/i.test(text);
}

export function chunkText(text: string, size = KNOWLEDGE_LIMITS.chunkChars, maxChunks = 40): string[] {
  const clean = stripMarkup(text).replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= size) return [clean];
  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length && chunks.length < maxChunks) {
    let end = Math.min(clean.length, start + size);
    if (end < clean.length) {
      const slice = clean.slice(start, end);
      const lastStop = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("? "), slice.lastIndexOf("! "));
      if (lastStop > size * 0.4) end = start + lastStop + 1;
    }
    chunks.push(clean.slice(start, end).trim());
    start = end;
  }
  return chunks.filter(Boolean);
}

export function pdfTopicTitle(text: string, pageNumber: number): string {
  const clean = stripMarkup(text).replace(/\s+/g, " ").trim();
  const sentence = clean.split(/(?<=[.!?])\s+/)[0] ?? clean;
  const words = sentence.split(/\s+/).filter(Boolean);
  if (words.length >= 4) return words.slice(0, 12).join(" ").replace(/[.:;]+$/, "");
  return clean.slice(0, 80) || `Page ${pageNumber}`;
}

const SYNONYMS: Record<string, string[]> = {
  coverage: ["cover", "covered", "policy"],
  cover: ["coverage", "covered"],
  covered: ["coverage", "cover"],
  crash: ["collision", "accident"],
  collision: ["crash", "accident"],
  accident: ["crash", "collision"],
  deductible: ["excess"],
  premium: ["price", "cost"],
  homeowners: ["home", "house"],
  home: ["house", "homeowners"],
  house: ["home", "homeowners"],
  renters: ["tenant", "renter"],
  quote: ["estimate"],
  discount: ["save", "saving"],
  car: ["auto", "vehicle"],
  auto: ["car", "vehicle"],
  drive: ["driving"],
  driving: ["drive"],
  ridetrak: ["righttrack"],
  righttrack: ["ridetrak"],
  file: ["filing", "filed"],
  filing: ["file", "filed"],
  filed: ["file", "filing"],
  froz: ["frozen", "freeze", "freezing", "froze"],
  froze: ["frozen", "freeze", "freezing"],
  frozen: ["froze", "freeze", "freezing"],
  freeze: ["froze", "frozen", "freezing"],
  freezing: ["froze", "frozen", "freeze", "winter", "cold"],
  burst: ["pipe", "leak"],
  pipe: ["burst", "plumbing"],
  start: ["jump", "battery", "roadside"],
  safe: ["safely"],
  safely: ["safe"],
  price: ["rate", "cost", "premium"],
  rate: ["price", "cost"],
};

function stemToken(token: string): string {
  let stem = token;
  if (stem.length > 5 && stem.endsWith("ing")) stem = stem.slice(0, -3);
  else if (stem.length > 4 && stem.endsWith("ly")) stem = stem.slice(0, -2);
  else if (stem.length > 4 && stem.endsWith("ed")) stem = stem.slice(0, -2);
  else if (stem.length > 4 && stem.endsWith("s") && !stem.endsWith("ss")) stem = stem.slice(0, -1);
  if (stem.length > 4 && stem.endsWith("e")) stem = stem.slice(0, -1);
  return stem;
}

function topicBias(query: string, chunk: KnowledgeChunkRow): number {
  const hay = `${chunk.url ?? ""} ${chunk.title ?? ""}`;
  if (/\b(?:pipe|burst|froze|frozen|sump|sewer)\b/i.test(query) && /water-backup|frozen-pipe|burst-pipe/i.test(hay)) return 3;
  if (/\b(?:start|freezing|roadside|tow)\b/i.test(query) && /roadside/i.test(hay)) return 3;
  if (/\bbundl/i.test(query) && /bundl/i.test(hay)) return 3;
  if (/\b(?:renters?|landlord|belongings)\b/i.test(query) && !/\bbundl/i.test(query) && /renters/i.test(hay)) return 3;
  if (/\bclaims?\b/i.test(query) && /claims-center|\/claims\b/i.test(hay)) {
    if (!/\b(?:business|commercial)\b/i.test(query) && /small-business|business-insurance/i.test(hay)) return 0;
    if (!/\b(?:auto|car)\b/i.test(query) && /auto-insurance-claims|car-insurance-claim/i.test(hay)) return 1;
    return /claims-center/i.test(hay) ? 4 : 3;
  }
  if (/\b(?:cold|winter|snap)\b/i.test(query) && /winter-weather/i.test(hay)) return 3;
  if (/\bfuel\b/i.test(query) && /roadside/i.test(hay)) return 3;
  if (/\b(?:save|saving|safely|righttrack|ridetrak)\b/i.test(query) && /discount|righttrack/i.test(hay)) return 3;
  return 0;
}

function missesNamedTopic(query: string, chunk: KnowledgeChunkRow): boolean {
  const hay = `${chunk.url ?? ""} ${chunk.title ?? ""} ${chunk.text}`;
  if (/\b(?:renters?|landlord)\b/i.test(query) && !/\bbundl/i.test(query) && !/\brenters?\b/i.test(hay)) return true;
  if (/\bsump\b/i.test(query) && !/\b(?:sump|water backup)\b/i.test(hay)) return true;
  if (/\bbundl/i.test(query) && !/\bbundl/i.test(hay)) return true;
  if (/\bclaims?\b/i.test(query) && !/\b(?:business|commercial)\b/i.test(query) && /small-business|business-insurance/i.test(hay)) return true;
  if (/\bclaims?\b/i.test(query) && !/\bclaim/i.test(`${chunk.title ?? ""} ${chunk.url ?? ""}`)) return true;
  if (/\bfuel\b/i.test(query) && /\b(?:roadside|tow|battery|start)\b/i.test(query) && !/roadside|fuel/i.test(hay)) return true;
  return false;
}

function homeBias(query: string, chunk: KnowledgeChunkRow): number {
  if (!/\b(home|house|homeowners)\b/i.test(query) || /\brenters?\b/i.test(query)) return 0;
  const hay = `${chunk.url ?? ""} ${chunk.title ?? ""}`;
  if (/homeowners|home-insurance|\/home\b/i.test(hay)) return 1;
  if (/renters/i.test(hay)) return -1;
  return 0;
}

function weakQueryToken(token: string): boolean {
  return new Set([
    "over", "year", "years", "dollar", "dollars", "says", "said", "just", "long", "take", "takes", "too", "apply", "applies",
    "had", "lot", "call", "called", "because", "overnight", "morning", "someone", "really", "actually",
    "good", "shape", "kept", "give", "given", "example", "examples", "something", "happen", "happens", "customer", "customers",
  ].flatMap((word) => [word, stemToken(word)])).has(token) || new Set([
    "over", "year", "years", "dollar", "dollars", "says", "said", "just", "long", "take", "takes", "too", "apply", "applies",
    "had", "lot", "call", "called", "because", "overnight", "morning", "someone", "really", "actually",
    "good", "shape", "kept", "give", "given", "example", "examples", "something", "happen", "happens", "customer", "customers",
  ].flatMap((word) => [word, stemToken(word)])).has(stemToken(token));
}

function tokenMatches(token: string, hay: Set<string>): boolean {
  const stem = stemToken(token);
  if (hay.has(stem) || hay.has(token)) return true;
  for (const synonym of SYNONYMS[token] ?? SYNONYMS[stem] ?? []) {
    if (hay.has(stemToken(synonym))) return true;
  }
  return false;
}

export function retrievalTokens(query: string): string[] {
  const base = contentTokens(query).map(stemToken);
  const extra: string[] = [];
  for (const token of base) {
    for (const synonym of SYNONYMS[token] ?? []) extra.push(stemToken(synonym));
  }
  return [...new Set([...base, ...extra])];
}

function hayTokens(text: string): Set<string> {
  return new Set(contentTokens(text).map(stemToken));
}

function chunkHay(chunk: KnowledgeChunkRow): Set<string> {
  const set = hayTokens(chunk.text);
  for (const token of hayTokens(chunk.title ?? "")) set.add(token);
  for (const token of hayTokens(chunk.url ?? "")) set.add(token);
  return set;
}

const GENERIC_SUPPORT = new Set(
  ["policy", "insurance", "coverage", "premium", "term", "auto", "car", "home", "house", "price", "cost", "rate", "pricing"].map(
    stemToken,
  ),
);

function supportWeight(token: string, weights?: Map<string, number>): number {
  const weight = weights?.get(token) ?? 1;
  if (weakQueryToken(token) || PRICE_WORDS.has(token) || GENERIC_SUPPORT.has(token) || GENERIC_SUPPORT.has(stemToken(token))) {
    return weight * 0.2;
  }
  return weight;
}

function scoreChunk(
  queryTokens: string[],
  chunk: KnowledgeChunkRow,
  query: string,
  weights?: Map<string, number>,
): { score: number; hits: number } {
  if (!queryTokens.length) return { score: 0, hits: 0 };
  const hayText = `${chunk.title ?? ""} ${cleanKnowledgeSnippet(chunk.text)}`;
  const set = hayTokens(hayText);
  if (!set.size) return { score: 0, hits: 0 };
  let hits = 0;
  let weighted = 0;
  let weightTotal = 0;
  for (const token of queryTokens) {
    const weight = weights?.get(token) ?? 1;
    weightTotal += weight;
    if (tokenMatches(token, set)) {
      hits += 1;
      weighted += weight;
    } else if (PRICE_WORDS.has(token) && (set.has("price") || set.has("pricing") || hasPrice(hayText))) {
      hits += 1;
      weighted += weight;
    }
  }
  if (asksPrice(query) && hasPrice(hayText) && hits >= 1) hits += 1;
  const coverage = weightTotal ? weighted / weightTotal : 0;
  const titleTokens = hayTokens(chunk.title ?? "");
  let titleHits = 0;
  for (const token of queryTokens) {
    if (tokenMatches(token, titleTokens)) titleHits += 1;
  }
  let score = coverage + titleHits * 0.08;
  if (/\b(?:start|battery|tow|stranded)\b/i.test(query) && /roadside/i.test(hayText)) score += 0.45;
  if (/\b(?:pipe|burst|froze|frozen|freezing)\b/i.test(query) && /\b(?:pipe|burst|frozen|water backup|water damage)\b/i.test(hayText)) score += 0.3;
  return { score: Math.min(1.4, score), hits };
}

function meaningfulMatch(queryTokens: string[], hits: number, score: number): boolean {
  if (hits < Math.min(KNOWLEDGE_LIMITS.retrieveMinHits, queryTokens.length)) return false;
  if (queryTokens.length >= 3 && hits < 2) return false;
  return score >= KNOWLEDGE_LIMITS.retrieveMinScore;
}

function sentenceScore(sentence: string, queryTokens: string[], query: string, weights?: Map<string, number>): number {
  const tokens = contentTokens(sentence);
  const unique = new Set(tokens);
  const stemmed = new Set(tokens.map(stemToken));
  let hits = 0;
  for (const q of queryTokens) {
    if (unique.has(q) || stemmed.has(stemToken(q)) || tokenMatches(q, stemmed)) {
      hits += 1 + (weights?.get(q) ?? 0);
    }
  }
  const complete = /[.!?]["')\]]?$/.test(sentence) ? 2 : 0;
  const lengthBonus = tokens.length >= 8 ? 1 : 0;
  const priceBonus = asksPrice(query) && hasPrice(sentence) ? 6 : 0;
  const questionPenalty = isQuestionSentence(sentence) ? 8 : 0;
  const durationBonus =
    /\b(how long|lasts?|duration|take)\b/i.test(query) &&
    /\b(?:\d+|four|five|ten|twenty)\s+(years?|months?|days?|weeks?|minutes?|hours?)\b/i.test(sentence)
      ? 6
      : 0;
  const hoursBonus =
    /\b(hours?|open|opening|saturday|sunday|weekday)\b/i.test(query) &&
    /\b\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\b/i.test(sentence)
      ? 8
      : 0;
  const coverageBonus =
    /\b(cover|coverage|covered)\b/i.test(query) && /\b(cover|covers|covered|coverage)\b/i.test(sentence)
      ? 6
      : 0;
  return hits * 3 + complete + lengthBonus + priceBonus + durationBonus + hoursBonus + coverageBonus - questionPenalty;
}

function bestSentence(text: string, queryTokens: string[], query: string, weights?: Map<string, number>): string {
  const cleaned = cleanKnowledgeSnippet(text).replace(/\?\./g, "?");
  const raw = cleaned.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const sentences = raw.filter((sentence) => looksLikeAnswer(sentence));
  if (!sentences.length) return "";
  let best = sentences[0]!;
  let bestScore = -1;
  let bestSupport = -1;
  let bestIndex = 0;
  const distinctive = queryTokens.filter((token) => !weakQueryToken(token));
  for (let i = 0; i < raw.length; i += 1) {
    const sentence = raw[i]!;
    if (!looksLikeAnswer(sentence) && !isQuestionSentence(sentence)) continue;
    const hay = hayTokens(sentence);
    const hedgeSentence =
      /\b(bring|lower|reduce|save|saving|down)\b/i.test(query) &&
      /\b(?:up or down|go up or down|goes up or down)\b/i.test(sentence);
    const support = hedgeSentence
      ? 0
      : distinctive.reduce(
          (sum, token) => sum + (tokenMatches(token, hay) ? supportWeight(token, weights) : 0),
          0,
        );
    const hedge =
      /\b(bring|lower|reduce|save|saving|down)\b/i.test(query) &&
      /\b(?:up or down|go up or down|goes up or down)\b/i.test(sentence)
        ? 20
        : 0;
    const savings =
      /\bsafe driving\b/i.test(query) &&
      /\bsafe driving\b/i.test(sentence) &&
      /\b(?:sav(?:e|es|ing|ings)|discount|%|lower|reduce)\b/i.test(sentence)
        ? 12
        : 0;
    const score = sentenceScore(sentence, queryTokens, query, weights) + savings - hedge;
    if (support > bestSupport || (support === bestSupport && score > bestScore)) {
      bestSupport = support;
      bestScore = score;
      best = sentence;
      bestIndex = i;
    }
  }
  if (isQuestionSentence(best)) {
    const answer = raw.slice(bestIndex + 1).find((sentence) => looksLikeAnswer(sentence));
    if (answer) best = answer;
  }
    if (!looksLikeAnswer(best)) return "";
  const passage = [best];
  for (let i = bestIndex + 1; i < raw.length && passage.length < 3; i += 1) {
    const next = raw[i]!;
    if (!looksLikeAnswer(next) || next.length > 220) break;
    if (/\b(?:up or down|go up or down|goes up or down)\b/i.test(next)) break;
    const nextHay = hayTokens(next);
    if (!queryTokens.some((token) => tokenMatches(token, nextHay))) break;
    const joined = `${passage.join(" ")} ${next}`;
    if (joined.length > 420) break;
    passage.push(next);
  }
  return passage
    .join(" ")
    .replace(/\s+(?:File a claim|Track a claim|Get a quote|Start a quote)\s*$/i, "")
    .replace(/\.{2,}/g, ".")
    .slice(0, 420);
}

export function pdfCitationUrl(sourceId: string, pageNumber: number | null): string {
  const page = pageNumber && pageNumber > 0 ? pageNumber : 1;
  return `https://${KNOWLEDGE_PDF_CITATION_HOST}/sources/${encodeURIComponent(sourceId)}?page=${page}`;
}

export function citationLabelForChunk(chunk: KnowledgeChunkRow): string {
  if (chunk.source_kind === "pdf" || chunk.page_number) {
    const name = chunk.filename || chunk.source_title || "PDF";
    return chunk.page_number ? `${name}, page ${chunk.page_number}` : name;
  }
  return chunk.url || chunk.title || chunk.source_title || "Knowledge source";
}

export interface KnowledgeRetrieveOptions {
  weights?: Map<string, number>;
  corpusSize?: number;
  missingFocusToken?: boolean;
}

export function knowledgeQueryWeights(query: string, corpusSize: number, docsFor: (token: string) => number): Map<string, number> {
  const weights = new Map<string, number>();
  for (const token of contentTokens(query).map(stemToken)) {
    const docs = docsFor(token);
    const rare = docs === 0 ? 3 : Math.log((corpusSize + 1) / (docs + 1)) + 0.2;
    weights.set(token, Math.max(0.15, rare));
  }
  return weights;
}

export function retrieveKnowledgeFacts(
  query: string,
  chunks: KnowledgeChunkRow[],
  maxFacts = KNOWLEDGE_LIMITS.retrieveMaxFacts,
  focus = query,
  options: KnowledgeRetrieveOptions = {},
): Fact[] {
  const queryTokens = contentTokens(query).map(stemToken);
  const focusTokens = contentTokens(focus).map(stemToken);
  if (!queryTokens.length || !chunks.length) return [];
  if (options.missingFocusToken) return [];
  const corpusSize = options.corpusSize ?? chunks.length;
  const weights = options.weights ?? new Map<string, number>();
  if (!options.weights && corpusSize >= 12) {
    const hayByChunk = chunks.map((chunk) => chunkHay(chunk));
    for (const token of queryTokens) {
      let docs = 0;
      for (const hay of hayByChunk) {
        if (tokenMatches(token, hay)) docs += 1;
      }
      const rare = docs === 0 ? 3 : Math.log((corpusSize + 1) / (docs + 1)) + 0.2;
      weights.set(token, Math.max(0.15, rare));
    }
    if ((focusTokens.length ? focusTokens : queryTokens).some((token) => {
      if (weakQueryToken(token)) return false;
      return !hayByChunk.some((hay) => tokenMatches(token, hay));
    })) {
      return [];
    }
  }
  const ranked = chunks
    .filter((chunk) => {
      if (chunk.url && isCommunityOrUtilityUrl(chunk.url, chunk.title ?? "")) return false;
      if (chunk.title && isCommunityOrUtilityUrl(chunk.url || "https://knowledge.cntxt.app/", chunk.title)) return false;
      if (/\(disambiguation\)/i.test(chunk.title ?? "") || /\bmay refer to\b/i.test(chunk.text.slice(0, 180))) return false;
      if (missesNamedTopic(query, chunk)) return false;
      return true;
    })
    .map((chunk) => ({ chunk, ...scoreChunk(queryTokens, chunk, query, weights) }))
    .filter((row) => {
      if (!meaningfulMatch(contentTokens(query).map(stemToken), row.hits, row.score)) return false;
      if (corpusSize < 12) return true;
      const focusSet = focusTokens.length ? focusTokens : queryTokens;
      const distinctive = focusSet.filter((token) => !weakQueryToken(token));
      if (!distinctive.length) return true;
      const hay = hayTokens(`${row.chunk.title ?? ""} ${row.chunk.url ?? ""} ${row.chunk.text}`);
      const matched = distinctive.filter((token) => tokenMatches(token, hay)).length;
      return matched >= Math.min(2, distinctive.length);
    })
    .map((row) => {
      const answer = bestSentence(row.chunk.text, queryTokens, query, weights);
      const answerScore = answer ? sentenceScore(answer, queryTokens, query, weights) : 0;
      return { ...row, answerScore };
    })
    .sort((a, b) => topicBias(query, b.chunk) - topicBias(query, a.chunk) || b.answerScore - a.answerScore || homeBias(query, b.chunk) - homeBias(query, a.chunk) || b.score - a.score);
  const facts: Fact[] = [];
  const seen = new Set<string>();
  for (const row of ranked) {
    const chunk = row.chunk;
    const key = `${chunk.source_id}:${chunk.page_number ?? ""}:${chunk.url ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const isPdf = chunk.source_kind === "pdf" || Boolean(chunk.page_number && !chunk.url?.startsWith("http"));
    const sourceUrl = isPdf
      ? pdfCitationUrl(chunk.source_id, chunk.page_number)
      : (chunk.url ?? "");
    if (!sourceUrl) continue;
    const label = citationLabelForChunk({ ...chunk, source_kind: isPdf ? "pdf" : chunk.source_kind });
    let text = bestSentence(chunk.text, queryTokens, query, weights);
    if (!text) continue;
    const words = text.split(/\s+/).filter(Boolean);
    if (
      words.length < 6 &&
      !hasPrice(text) &&
      !/\b\d/.test(text) &&
      !/\b(?:four|five|ten|twenty)\s+(?:minutes?|hours?|days?)\b/i.test(text)
    ) continue;
    const sentenceHay = hayTokens(text);
    if (corpusSize >= 12) {
      const distinctive = [...(focusTokens.length ? focusTokens : queryTokens)].filter((token) => !weakQueryToken(token));
      const sentenceOrTitle = new Set([...sentenceHay, ...hayTokens(`${chunk.title ?? ""} ${chunk.url ?? ""}`)]);
      const matched = distinctive.filter((token) => tokenMatches(token, sentenceOrTitle)).length;
      const need = distinctive.length >= 4 ? 2 : Math.min(2, distinctive.length);
      if (distinctive.length && matched < need) {
        continue;
      }
      const specific = distinctive.filter((token) => !GENERIC_SUPPORT.has(token) && !GENERIC_SUPPORT.has(stemToken(token)));
      if (specific.length && !specific.some((token) => tokenMatches(token, sentenceOrTitle))) {
        continue;
      }
    } else if (sentenceScore(text, queryTokens, query) < 3 && !queryTokens.some((token) => tokenMatches(token, sentenceHay))) {
      continue;
    }
    const title = cleanKnowledgeTitle(String(chunk.title ?? ""), chunk.url ?? "") || String(chunk.title ?? "").trim();
    if (title && text.toLowerCase().startsWith(title.toLowerCase())) {
      const rest = text.slice(title.length).replace(/^[\s.:;-]+/, "").trim();
      if (rest.split(/\s+/).length >= 6) text = rest;
    }
    const topic = isPdf
      ? (title && !/\.pdf$/i.test(title) ? title : pdfTopicTitle(chunk.text, chunk.page_number ?? 1))
      : (title || label);
    facts.push({
      text,
      sourceUrl,
      sourceTitle: topic,
      publisher: "Your knowledge",
      provider: "knowledge",
      citationLabel: label,
      pageNumber: chunk.page_number ?? undefined,
      knowledgeBaseId: chunk.knowledge_base_id,
      sourceKind: isPdf ? "pdf" : "website",
      private: true,
    });
    if (facts.length >= maxFacts) break;
  }
  if (facts.length < 2) return facts;
  const queryHay = hayTokens(query);
  const leadHay = hayTokens(`${facts[0]?.sourceTitle ?? ""} ${facts[0]?.sourceUrl ?? ""} ${facts[0]?.text ?? ""}`);
  return facts.filter((fact, index) => {
    if (index === 0) return true;
    const extra = [...hayTokens(`${fact.sourceTitle ?? ""} ${fact.sourceUrl ?? ""}`)].filter(
      (token) => token.length > 3 && !queryHay.has(token) && !leadHay.has(token) && !weakQueryToken(token),
    );
    return extra.length === 0;
  });
}

const CANDIDATE_KEEP = 60;

/** Score a large corpus in batches and keep only the chunks that can answer the query. */
export async function selectKnowledgeCandidates(
  query: string,
  focus: string,
  readBatch: (offset: number, limit: number) => Promise<KnowledgeChunkRow[]>,
  total: number,
): Promise<{ chunks: KnowledgeChunkRow[]; weights: Map<string, number>; missingFocusToken: boolean; corpusSize: number }> {
  const queryTokens = contentTokens(query).map(stemToken);
  const focusTokens = contentTokens(focus).map(stemToken);
  const tracked = [...new Set([...queryTokens, ...focusTokens])];
  const docs = new Map<string, number>();
  for (const token of tracked) docs.set(token, 0);
  const batchSize = 200;
  for (let offset = 0; offset < total; offset += batchSize) {
    const batch = await readBatch(offset, batchSize);
    for (const chunk of batch) {
      const hay = chunkHay(chunk);
      for (const token of tracked) {
        if (tokenMatches(token, hay)) docs.set(token, (docs.get(token) ?? 0) + 1);
      }
    }
    if (batch.length < batchSize) break;
  }
  const weights = knowledgeQueryWeights(query, total, (token) => docs.get(token) ?? 0);
  const missingFocusToken = (focusTokens.length ? focusTokens : queryTokens).some((token) => {
    if (weakQueryToken(token)) return false;
    return (docs.get(token) ?? 0) === 0;
  });
  if (missingFocusToken) {
    return { chunks: [], weights, missingFocusToken: true, corpusSize: total };
  }
  const kept: { chunk: KnowledgeChunkRow; score: number; hits: number; answer: number }[] = [];
  for (let offset = 0; offset < total; offset += batchSize) {
    const batch = await readBatch(offset, batchSize);
    for (const chunk of batch) {
      if (chunk.url && isCommunityOrUtilityUrl(chunk.url, chunk.title ?? "")) continue;
      const scored = scoreChunk(queryTokens, chunk, query, weights);
      if (!meaningfulMatch(queryTokens, scored.hits, scored.score)) continue;
      const answerText = bestSentence(chunk.text, queryTokens, query, weights);
      const answer = answerText ? sentenceScore(answerText, queryTokens, query, weights) : 0;
      kept.push({ chunk, score: scored.score, hits: scored.hits, answer });
      kept.sort((a, b) => b.answer - a.answer || b.score - a.score || b.hits - a.hits);
      if (kept.length > CANDIDATE_KEEP) kept.length = CANDIDATE_KEEP;
    }
    if (batch.length < batchSize) break;
  }
  return { chunks: kept.map((row) => row.chunk), weights, missingFocusToken: false, corpusSize: total };
}

export function mergeKnowledgeAndPublicFacts(knowledge: Fact[], publicFacts: Fact[], max = 3): Fact[] {
  const out: Fact[] = [];
  const seen = new Set<string>();
  const push = (fact: Fact) => {
    const key = `${fact.sourceUrl ?? ""}:${fact.text}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(fact);
  };
  for (const fact of knowledge) push(fact);
  for (const fact of publicFacts) {
    if (out.length >= max) break;
    push(fact);
  }
  return out.slice(0, max);
}

export function isPrivateKnowledgeFact(fact: { provider?: string; private?: boolean } | null | undefined): boolean {
  return Boolean(fact && (fact.provider === "knowledge" || fact.private === true));
}

export function redactPrivateKnowledgeFromSnapshot(snapshot: unknown): unknown {
  if (!snapshot || typeof snapshot !== "object") return snapshot;
  const copy = structuredClone(snapshot) as {
    pages?: { facts?: { provider?: string; private?: boolean }[] }[];
  };
  if (!Array.isArray(copy.pages)) return copy;
  for (const page of copy.pages) {
    if (!Array.isArray(page.facts)) continue;
    page.facts = page.facts.filter((fact) => !isPrivateKnowledgeFact(fact));
  }
  return copy;
}

export function ftsMatchQuery(query: string): string {
  const raw = contentTokens(query);
  const extra: string[] = [];
  for (const token of raw) {
    extra.push(stemToken(token));
    for (const synonym of SYNONYMS[token] ?? SYNONYMS[stemToken(token)] ?? []) extra.push(synonym);
  }
  const tokens = [...new Set([...raw, ...extra])]
    .map((token) => token.replace(/[^a-z0-9]/g, ""))
    .filter((token) => token.length > 2)
    .slice(0, 16);
  return tokens.map((token) => (token.length >= 4 ? `${token}*` : `"${token}"`)).join(" OR ");
}
