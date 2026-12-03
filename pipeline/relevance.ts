import { matchTokens } from "./claims.js";
import { extractEntityPhrases } from "./entities.js";
import type { SearchHit } from "./research.js";
import type { DiscourseSnapshot } from "./discourse.js";

const QUERY_STOP = new Set([
  "wonder",
  "wondering",
  "interesting",
  "species",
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
  "tiny",
  "tiniest",
  "small",
  "smallest",
  "big",
  "biggest",
  "huge",
  "largest",
  "massive",
  "enormous",
  "giant",
  "miniature",
]);

function researchTokensFromText(text: string): string[] {
  return matchTokens(text).filter((token) => !QUERY_STOP.has(token));
}

function normalizeHaystack(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function phraseInTitle(phrase: string, title: string): boolean {
  const normTitle = normalizeHaystack(title);
  const parts = phrase
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((p) => p.length > 1);
  if (parts.length === 0) return false;
  return parts.every((part) => normTitle.includes(part));
}

function homonymRejectsHit(claimText: string, hitTitle: string, entities: string[]): boolean {
  const title = hitTitle.toLowerCase();
  const claim = claimText.toLowerCase();
  const multi = entities.find((e) => e.split(/\s+/).length >= 2);
  if (!multi) return false;
  const multiLower = multi.toLowerCase();
  const titleHasPhrase = phraseInTitle(multi, hitTitle);
  if (titleHasPhrase) return false;
  const sharedToken = multiLower
    .split(/[^\p{L}\p{N}]+/u)
    .find((t) => t.length > 3 && title.includes(t));
  if (!sharedToken) return false;
  const spiderCtx = /\b(?:spider|spiders|latrodectus|venom|poison|poisonous)\b/.test(claim);
  if (spiderCtx && /\bblack\s+widow\b/.test(title) && !/\b(?:spider|latrodectus)\b/.test(title)) {
    return true;
  }
  return sharedToken === "widow" || (sharedToken === "black" && /\bblack\s+widow\b/.test(title));
}

export function anchorTokensForRelevance(
  claimText: string,
  discourse?: DiscourseSnapshot,
): string[] {
  const claimTokens = researchTokensFromText(claimText);
  const extra = discourse?.anchors?.filter((t) => !QUERY_STOP.has(t)) ?? [];
  const merged = [
    ...new Set([
      ...(discourse?.primaryAnchor ? [discourse.primaryAnchor] : []),
      ...claimTokens,
      ...extra,
    ]),
  ];
  return merged.filter((token) => token.length > 1);
}

/** Score whether a search hit matches spoken subject tokens (not homonyms like Wonder). */
export function scoreHitRelevance(
  hit: SearchHit,
  claimText: string,
  discourse?: DiscourseSnapshot,
): number {
  const entities = extractEntityPhrases(claimText);
  if (homonymRejectsHit(claimText, hit.title ?? "", entities)) return 0;

  const hitTitle = hit.title ?? "";
  const strictEntities = entities.filter((phrase) => phrase.split(/\s+/).length >= 2);
  if (strictEntities.length > 0) {
    const haystack = normalizeHaystack(`${hitTitle} ${hit.content ?? ""}`);
    const entityMatch = strictEntities.some((phrase) => {
      const parts = phrase
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((p) => p.length > 1);
      if (parts.length === 0) return false;
      if (parts.length >= 2) return parts.every((part) => haystack.includes(part));
      return haystack.includes(parts[0]!);
    });
    if (!entityMatch) return 0;
  }

  const anchors = anchorTokensForRelevance(claimText, discourse);
  if (anchors.length === 0) return 0;
  const title = hitTitle.toLowerCase();
  const hay = normalizeHaystack(`${hitTitle} ${hit.content ?? ""}`);
  if (title.includes("wonder") && !anchors.includes("wonder")) return 0;
  if (discourse?.primaryAnchor && title.includes("wonder")) {
    const anchor = discourse.primaryAnchor.toLowerCase();
    if (anchor && !title.includes(anchor)) return 0;
  }
  const hits = anchors.filter((token) => hay.includes(token));
  return hits.length / anchors.length;
}

export function filterRelevantHits(
  hits: SearchHit[],
  claimText: string,
  discourse?: DiscourseSnapshot,
  minScore = 0.2,
): SearchHit[] {
  const entityCount = extractEntityPhrases(claimText).length;
  const threshold = entityCount >= 2 ? Math.max(minScore, 0.35) : minScore;
  return hits.filter((hit) => scoreHitRelevance(hit, claimText, discourse) >= threshold);
}