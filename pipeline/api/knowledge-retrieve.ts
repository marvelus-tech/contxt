import type { Fact } from "../types.js";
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
  "when", "where", "which", "will", "would", "could", "should", "a", "an", "of", "to",
  "in", "on", "at", "by", "or", "as", "is", "it", "be", "we", "our",
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));
}

export function chunkText(text: string, size = KNOWLEDGE_LIMITS.chunkChars): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= size) return [clean];
  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length && chunks.length < KNOWLEDGE_LIMITS.maxChunksPerSource) {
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

function scoreChunk(queryTokens: string[], chunk: KnowledgeChunkRow): number {
  if (!queryTokens.length) return 0;
  const hay = tokenize(`${chunk.title ?? ""} ${chunk.text}`);
  if (!hay.length) return 0;
  const set = new Set(hay);
  let hits = 0;
  for (const token of queryTokens) {
    if (set.has(token)) hits += 1;
  }
  const coverage = hits / queryTokens.length;
  const titleTokens = new Set(tokenize(chunk.title ?? ""));
  let titleHits = 0;
  for (const token of queryTokens) {
    if (titleTokens.has(token)) titleHits += 1;
  }
  return coverage + titleHits * 0.08;
}

function bestSentence(text: string, queryTokens: string[]): string {
  const sentences = text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  if (!sentences.length) return text.slice(0, 280);
  let best = sentences[0]!;
  let bestScore = -1;
  for (const sentence of sentences) {
    const tokens = tokenize(sentence);
    const unique = new Set(tokens);
    let hits = 0;
    for (const q of queryTokens) if (unique.has(q)) hits += 1;
    const complete = /[.!?]["')\]]?$/.test(sentence) ? 2 : 0;
    const lengthBonus = tokens.length >= 8 ? 1 : 0;
    const score = hits * 3 + complete + lengthBonus;
    if (score > bestScore) {
      bestScore = score;
      best = sentence;
    }
  }
  return best.slice(0, 320);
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
  const queryTokens = tokenize(query);
  if (!queryTokens.length || !chunks.length) return [];
  const ranked = chunks
    .map((chunk) => ({ chunk, score: scoreChunk(queryTokens, chunk) }))
    .filter((row) => row.score >= KNOWLEDGE_LIMITS.retrieveMinScore)
    .sort((a, b) => b.score - a.score);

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
    let text = bestSentence(chunk.text, queryTokens);
    const title = String(chunk.title ?? "").trim();
    if (title && text.toLowerCase().startsWith(title.toLowerCase())) {
      const rest = text.slice(title.length).replace(/^[\s.:;-]+/, "").trim();
      if (rest.split(/\s+/).length >= 6) text = rest;
    }
    facts.push({
      text,
      sourceUrl,
      sourceTitle: String(chunk.title ?? "").trim() || label,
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
