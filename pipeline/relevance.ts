import { matchTokens } from "./claims.js";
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

export function anchorTokensForRelevance(
  claimText: string,
  discourse?: DiscourseSnapshot,
): string[] {
  const claimTokens = researchTokensFromText(claimText);
  const extra = discourse?.anchors?.filter((t) => !QUERY_STOP.has(t)) ?? [];
  const merged = [...new Set([...(discourse?.primaryAnchor ? [discourse.primaryAnchor] : []), ...claimTokens, ...extra])];
  return merged.filter((token) => token.length > 1);
}

/** Score whether a search hit matches spoken subject tokens (not homonyms like Wonder). */
export function scoreHitRelevance(
  hit: SearchHit,
  claimText: string,
  discourse?: DiscourseSnapshot,
): number {
  const anchors = anchorTokensForRelevance(claimText, discourse);
  if (anchors.length === 0) return 0;
  const title = (hit.title ?? "").toLowerCase();
  const hay = normalizeHaystack(`${hit.title ?? ""} ${hit.content ?? ""}`);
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
  return hits.filter((hit) => scoreHitRelevance(hit, claimText, discourse) >= minScore);
}