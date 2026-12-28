import type { Fact } from "../types.js";
import { isCommunityOrUtilityUrl, stripMarkup } from "./knowledge-html.js";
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
  return tokenize(text).filter((token) => !/^\d+$/.test(token) && !UNITS.has(token));
}

export function cleanKnowledgeSnippet(text: string): string {
  return stripMarkup(text)
    .replace(/\[\s*citation needed\s*\]/gi, " ")
    .replace(/\?\./g, "?")
    .replace(/\s+/g, " ")
    .trim();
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

function looksLikeAnswer(sentence: string): boolean {
  const clean = sentence.trim();
  if (!clean || isQuestionSentence(clean)) return false;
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

function scoreChunk(queryTokens: string[], chunk: KnowledgeChunkRow, query: string): { score: number; hits: number } {
  if (!queryTokens.length) return { score: 0, hits: 0 };
  const hayText = `${chunk.title ?? ""} ${cleanKnowledgeSnippet(chunk.text)}`;
  const hay = contentTokens(hayText);
  if (!hay.length) return { score: 0, hits: 0 };
  const set = new Set(hay);
  let hits = 0;
  for (const token of queryTokens) {
    if (set.has(token)) hits += 1;
    else if (PRICE_WORDS.has(token) && (set.has("price") || set.has("pricing") || hasPrice(hayText))) hits += 1;
  }
  if (asksPrice(query) && hasPrice(hayText) && hits >= 1) hits += 1;
  const coverage = hits / queryTokens.length;
  const titleTokens = new Set(contentTokens(chunk.title ?? ""));
  let titleHits = 0;
  for (const token of queryTokens) {
    if (titleTokens.has(token)) titleHits += 1;
  }
  return { score: Math.min(1.4, coverage + titleHits * 0.08), hits };
}

function meaningfulMatch(queryTokens: string[], hits: number, score: number): boolean {
  if (hits < Math.min(KNOWLEDGE_LIMITS.retrieveMinHits, queryTokens.length)) return false;
  if (queryTokens.length >= 3 && hits < 2) return false;
  return score >= KNOWLEDGE_LIMITS.retrieveMinScore;
}

function stemToken(token: string): string {
  return token.length > 4 && token.endsWith("s") && !token.endsWith("ss") ? token.slice(0, -1) : token;
}

function sentenceScore(sentence: string, queryTokens: string[], query: string): number {
  const tokens = contentTokens(sentence);
  const unique = new Set(tokens);
  const stemmed = new Set(tokens.map(stemToken));
  let hits = 0;
  for (const q of queryTokens) {
    if (unique.has(q) || stemmed.has(stemToken(q))) hits += 1;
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
  return hits * 3 + complete + lengthBonus + priceBonus + durationBonus + hoursBonus - questionPenalty;
}

function bestSentence(text: string, queryTokens: string[], query: string): string {
  const cleaned = cleanKnowledgeSnippet(text).replace(/\?\./g, "?");
  const raw = cleaned.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const sentences = raw.filter((sentence) => looksLikeAnswer(sentence));
  if (!sentences.length) return "";
  let best = sentences[0]!;
  let bestScore = -1;
  let bestIndex = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const sentence = raw[i]!;
    if (!looksLikeAnswer(sentence) && !isQuestionSentence(sentence)) continue;
    const score = sentenceScore(sentence, queryTokens, query);
    if (score > bestScore) {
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
  return best.replace(/\.{2,}/g, ".").slice(0, 320);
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

export function retrieveKnowledgeFacts(
  query: string,
  chunks: KnowledgeChunkRow[],
  maxFacts = KNOWLEDGE_LIMITS.retrieveMaxFacts,
): Fact[] {
  const queryTokens = contentTokens(query);
  if (!queryTokens.length || !chunks.length) return [];
  const ranked = chunks
    .filter((chunk) => {
      if (chunk.url && isCommunityOrUtilityUrl(chunk.url, chunk.title ?? "")) return false;
      if (chunk.title && isCommunityOrUtilityUrl(chunk.url || "https://knowledge.cntxt.app/", chunk.title)) return false;
      if (/\(disambiguation\)/i.test(chunk.title ?? "") || /\bmay refer to\b/i.test(chunk.text.slice(0, 180))) return false;
      return true;
    })
    .map((chunk) => {
      const scored = scoreChunk(queryTokens, chunk, query);
      const answer = bestSentence(chunk.text, queryTokens, query);
      const answerScore = answer ? sentenceScore(answer, queryTokens, query) : 0;
      return { chunk, ...scored, answerScore };
    })
    .filter((row) => meaningfulMatch(queryTokens, row.hits, row.score))
    .sort((a, b) => b.answerScore - a.answerScore || b.score - a.score);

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
    let text = bestSentence(chunk.text, queryTokens, query);
    if (!text) continue;
    const title = String(chunk.title ?? "").trim();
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
  return facts;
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
  const tokens = contentTokens(query).slice(0, 8);
  return tokens.map((token) => `"${token.replace(/"/g, "")}"`).join(" OR ");
}
