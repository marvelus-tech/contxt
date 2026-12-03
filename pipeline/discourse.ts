import { matchTokens } from "./claims.js";
import { entityPhrasesToTokens, extractEntityPhrases } from "./entities.js";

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
  "widow",
  "black",
]);

const WEAK_ALONE = new Set(["tiny", "widow", "black"]);

export interface DiscourseSnapshot {
  anchors: string[];
  recentText: string;
  dominantEntities: string[];
  primaryAnchor: string;
}

interface DiscourseEntry {
  text: string;
  mediaMs: number;
}

const MAX_AGE_MS = 120_000;
const MAX_ENTRIES = 12;
const RECENT_BOOST_MS = 20_000;

function anchorAllowed(token: string, entityTokens: Set<string>): boolean {
  if (WEAK_ALONE.has(token) && !entityTokens.has(token)) return false;
  return true;
}

/** Rolling session context for live speech (no LLM). */
export class SessionDiscourseBuffer {
  private entries: DiscourseEntry[] = [];

  push(text: string, mediaMs: number): void {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.entries.push({ text: trimmed, mediaMs });
    this.prune(mediaMs);
  }

  private prune(mediaMs: number): void {
    this.entries = this.entries.filter((entry) => mediaMs - entry.mediaMs <= MAX_AGE_MS);
    if (this.entries.length > MAX_ENTRIES) {
      this.entries = this.entries.slice(-MAX_ENTRIES);
    }
  }

  snapshot(mediaMs: number): DiscourseSnapshot {
    this.prune(mediaMs);
    const recentText = this.entries.map((entry) => entry.text).join(" ");
    const entityPhrases = extractEntityPhrases(recentText);
    const dominantEntities = entityPhrasesToTokens(entityPhrases).filter((w) => !QUERY_STOP.has(w));

    const entityTokenSet = new Set(dominantEntities);
    const tokenWeights = new Map<string, number>();
    for (const entry of this.entries) {
      const boost = mediaMs - entry.mediaMs <= RECENT_BOOST_MS ? 2 : 1;
      for (const token of matchTokens(entry.text)) {
        if (QUERY_STOP.has(token) || !anchorAllowed(token, entityTokenSet)) continue;
        if (!entityTokenSet.has(token)) continue;
        tokenWeights.set(token, (tokenWeights.get(token) ?? 0) + boost);
      }
      for (const entity of dominantEntities) {
        tokenWeights.set(entity, (tokenWeights.get(entity) ?? 0) + boost);
      }
    }

    const priorText = this.entries
      .slice(0, -1)
      .map((entry) => entry.text)
      .join(" ");
    const priorEntities = entityPhrasesToTokens(extractEntityPhrases(priorText));
    const latestEntities = entityPhrasesToTokens(
      extractEntityPhrases(this.entries.at(-1)?.text ?? ""),
    );
    const topicBoundary =
      priorEntities.length > 0 &&
      latestEntities.length > 0 &&
      !latestEntities.some((token) => priorEntities.includes(token));

    let primaryAnchor = "";
    if (!topicBoundary) {
      let best = 0;
      for (const entity of dominantEntities) {
        const weight = tokenWeights.get(entity) ?? 0;
        if (weight > best) {
          best = weight;
          primaryAnchor = entity;
        }
      }
    }

    const anchors = [
      ...new Set([
        ...matchTokens(recentText).filter((t) => !QUERY_STOP.has(t) && entityTokenSet.has(t)),
        ...dominantEntities,
      ]),
    ];
    if (primaryAnchor && !anchors.includes(primaryAnchor)) anchors.unshift(primaryAnchor);

    return { anchors, recentText, dominantEntities, primaryAnchor };
  }
}