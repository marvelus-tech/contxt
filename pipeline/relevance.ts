import { digitizeNumbers } from "./numbers.js";
import {
  claimTokenOverlap,
  episodeTitleWithoutClaimContext,
  MIN_ARTICLE_MATCH_SCORE,
  normalizeMatchHaystack,
  phraseInHaystack,
  scoreArticleForClaim,
  titleMatchesEntityPhrase,
} from "./article-match.js";
import { claimSubjectPhrases } from "./entities.js";
import {
  cleanWikipediaSnippet,
  isMeaningfulFactText,
  isSnippetFragment,
} from "./snippets.js";
import type { SearchHit } from "./research.js";
import type { DiscourseSnapshot } from "./discourse.js";
import { matchTokens } from "./claims.js";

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

function isMegaDigitToken(token: string): boolean {
  return /^\d{7,}$/.test(token);
}

function scaleWordsFromText(text: string): string[] {
  const lower = text.toLowerCase();
  return (["trillion", "billion", "million", "thousand"] as const).filter((scale) =>
    lower.includes(scale),
  );
}

function researchTokensFromText(text: string): string[] {
  const tokens = matchTokens(text).filter(
    (token) =>
      !QUERY_STOP.has(token) &&
      !isMegaDigitToken(token) &&
      !/^\d+$/.test(token) &&
      !/^(?:19|20)\d{2}$/.test(token),
  );
  for (const scale of scaleWordsFromText(text)) {
    if (!tokens.includes(scale)) tokens.push(scale);
  }
  return tokens;
}

function phraseInTitle(phrase: string, title: string): boolean {
  return titleMatchesEntityPhrase(title, phrase);
}

function isGenericGeoEntity(phrase: string): boolean {
  const norm = phrase
    .trim()
    .toLowerCase()
    .replace(/^the\s+/, "");
  return (
    norm === "united states" ||
    norm === "u.s." ||
    norm === "u.s" ||
    norm === "united kingdom" ||
    norm === "uk" ||
    norm === "u.k."
  );
}

function personEntityPhrases(entities: string[]): string[] {
  return entities.filter((phrase) => {
    const stripped = phrase.replace(/^The\s+/i, "").trim();
    if (isGenericGeoEntity(stripped)) return false;
    if (/\b(?:candidate|election|campaign|independent|presidential|spider|spiders|widow)\b/i.test(stripped)) {
      return false;
    }
    const parts = stripped.split(/\s+/).filter(Boolean);
    if (parts.length < 2) return false;
    return parts.every((part) => /^[A-Z\p{L}]/u.test(part));
  });
}

function tangentialPolicyRejectsHit(
  claimText: string,
  hitTitle: string,
  entities: string[],
): boolean {
  const people = personEntityPhrases(entities);
  if (people.length === 0) return false;
  if (!/\b(?:president|presidency|governor|senator|candidate|prime minister)\b/i.test(claimText)) {
    return false;
  }
  const title = hitTitle.toLowerCase();
  const looksLikePolicy =
    /\b(?:act|policy|relations|treaty|agreement|sanctions)\b/i.test(hitTitle);
  if (!looksLikePolicy) return false;
  const primary = people[0]!;
  const nameParts = primary
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((p) => p.length > 2);
  if (nameParts.some((part) => title.includes(part))) return false;
  return true;
}

function surnameOnlyInstitutionRejectsHit(
  claimText: string,
  hitTitle: string,
  entities: string[],
): boolean {
  const people = personEntityPhrases(entities);
  if (people.length === 0) return false;
  const title = hitTitle.toLowerCase();
  if (/\b(?:school|university|college|library|museum|airport|highway|act)\b/.test(title)) {
    const primary = people[0]!;
    const parts = primary
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((p) => p.length > 2);
    const first = parts[0];
    const last = parts.at(-1);
    if (last && title.includes(last) && first && !title.includes(first)) return true;
  }
  return false;
}

function multiWordSubjectEntities(entities: string[]): string[] {
  return entities.filter((e) => {
    const stripped = e.replace(/^The\s+/i, "").trim();
    return stripped.split(/\s+/).length >= 2 && !isGenericGeoEntity(stripped);
  });
}

function subjectEntitiesForMatch(claimText: string, entities: string[]): string[] {
  const people = personEntityPhrases(entities);
  if (people.length > 0) return people;
  const multi = multiWordSubjectEntities(entities);
  if (multi.length > 0) return multi;
  return entities.filter((e) => e.split(/\s+/).length >= 1 && !isGenericGeoEntity(e.replace(/^The\s+/i, "")));
}

function hitTitleMatchesSubject(hit: SearchHit, claimText: string, entities: string[]): boolean {
  const multi = subjectEntitiesForMatch(claimText, entities);
  const singles = entities
    .map((e) => e.replace(/^The\s+/i, "").trim())
    .filter((e) => e.split(/\s+/).length === 1 && e.length > 3 && !isGenericGeoEntity(e));
  if (multi.length === 0 && singles.length > 0) {
    const hay = normalizeMatchHaystack(hit.title ?? "");
    return singles.some((word) => {
      const w = word.toLowerCase();
      const stem = w.replace(/s$/, "");
      return hay.includes(w) || (stem.length > 3 && hay.includes(stem));
    });
  }
  if (multi.length === 0) return true;

  const title = hit.title ?? "";
  if (/^list of\b/i.test(title) && !/\blist of\b/i.test(claimText)) return false;
  if (/\bmay refer to:\b/i.test(hit.content ?? "")) return false;
  if (multi.some((phrase) => phraseInTitle(phrase, title))) return true;

  const personPhrase = multi.find((phrase) => personEntityPhrases([phrase]).length > 0);
  if (personPhrase) {
    const surname = personPhrase
      .replace(/^The\s+/i, "")
      .trim()
      .split(/\s+/)
      .filter((part) => part.length > 2)
      .at(-1)
      ?.toLowerCase();
    if (surname && normalizeMatchHaystack(title).includes(surname)) return true;
  }

  const primary = multi[0]!;
  const bodyHay = normalizeMatchHaystack(`${title} ${hit.content ?? ""}`);
  const parts = primary
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((p) => p.length > 2);
  if (parts.length >= 2) {
    const matched = parts.filter((part) => bodyHay.includes(part));
    const required = Math.max(2, Math.ceil(parts.length * 0.66));
    if (matched.length >= required) return true;
  }

  return false;
}

function incompleteEntityInHit(hit: SearchHit, claimText: string, entities: string[]): boolean {
  const multi = subjectEntitiesForMatch(claimText, entities)[0];
  if (!multi) return false;
  const parts = multi
    .toLowerCase()
    .replace(/^the\s+/, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((p) => p.length > 2);
  if (parts.length < 2) return false;
  const hay = normalizeMatchHaystack(`${hit.title ?? ""} ${hit.content ?? ""}`);
  const matched = parts.filter((part) => hay.includes(part));
  if (matched.length === parts.length) return false;
  if (phraseInTitle(multi, hit.title ?? "") || phraseInHaystack(multi, hay)) return false;
  const required = Math.max(2, Math.ceil(parts.length * 0.66));
  if (matched.length >= required) return false;
  return true;
}

function partialEntityHomonymRejectsHit(
  hit: SearchHit,
  claimText: string,
  entities: string[],
): boolean {
  const multi = subjectEntitiesForMatch(claimText, entities)[0];
  if (!multi) return false;
  const title = hit.title ?? "";
  if (phraseInTitle(multi, title) || phraseInHaystack(multi, `${title} ${hit.content ?? ""}`)) {
    return false;
  }
  const entityParts = multi
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((p) => p.length > 2);
  const matched = entityParts.filter((p) => normalizeMatchHaystack(title).includes(p));
  if (matched.length === 0) return false;
  if (matched.length >= Math.ceil(entityParts.length / 2)) return false;
  return true;
}

function genericOfficeRejectsHit(claimText: string, hitTitle: string): boolean {
  const title = hitTitle.trim().toLowerCase();
  if (title === "president of the united states" || title === "list of presidents of the united states") {
    return personEntityPhrases(claimSubjectPhrases(claimText)).length > 0;
  }
  return false;
}

function tangentialElectionYearReject(claimText: string, hitTitle: string): boolean {
  if (!/\b(?:candidate|election|campaign|\bran\b)/i.test(claimText)) return false;
  if (
    /\bvice presidential\b/i.test(hitTitle) &&
    /\bpresidential\b/i.test(claimText) &&
    !/\bvice\b/i.test(claimText)
  ) {
    return true;
  }
  const claimYears = digitizeNumbers(claimText).match(/\b(?:19|20)\d{2}\b/g) ?? [];
  const titleYears = hitTitle.match(/\b(?:19|20)\d{2}\b/g) ?? [];
  if (claimYears.length > 0 && titleYears.length > 0) {
    return !titleYears.some((year) => claimYears.some((cy) => cy === year));
  }
  return false;
}

function tangentialEpisodeRejectsHit(
  claimText: string,
  hitTitle: string,
  entities: string[],
): boolean {
  if (!episodeTitleWithoutClaimContext(hitTitle, claimText)) return false;
  const multi =
    personEntityPhrases(entities)[0] ??
    entities.find((e) => e.split(/\s+/).length >= 2 && !isGenericGeoEntity(e.replace(/^The\s+/i, "")));
  if (!multi) return false;
  const surname = multi
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((p) => p.length > 2)
    .at(-1);
  if (!surname || !hitTitle.toLowerCase().includes(surname)) return false;
  if (/\b(?:presidency of|presidential campaign|presidential election)\b/i.test(hitTitle)) {
    return false;
  }
  return true;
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

function entitiesForClaim(claimText: string): string[] {
  return claimSubjectPhrases(claimText);
}

function primaryEntityForClaim(claimText: string): string | undefined {
  const entities = entitiesForClaim(claimText);
  const people = personEntityPhrases(entities);
  if (people.length > 0) return people[0];
  return (
    entities.find((e) => !isGenericGeoEntity(e.replace(/^The\s+/i, "")) && e.split(/\s+/).length >= 2) ??
    entities[0]
  );
}

export function scoreHitRelevance(
  hit: SearchHit,
  claimText: string,
  discourse?: DiscourseSnapshot,
): number {
  const entities = entitiesForClaim(claimText);
  const entity = primaryEntityForClaim(claimText) ?? entities[0] ?? "";
  if (/^list of\b/i.test((hit.title ?? "").trim()) && !/\blist of\b/i.test(claimText)) return 0;
  if (/\bwonder\b/i.test(hit.title ?? "") && !/\bwonder\b/i.test(claimText)) return 0;
  if (genericOfficeRejectsHit(claimText, hit.title ?? "")) return 0;
  if (incompleteEntityInHit(hit, claimText, entities)) return 0;
  if (partialEntityHomonymRejectsHit(hit, claimText, entities)) return 0;
  if (tangentialPolicyRejectsHit(claimText, hit.title ?? "", entities)) return 0;
  if (surnameOnlyInstitutionRejectsHit(claimText, hit.title ?? "", entities)) return 0;
  if (tangentialEpisodeRejectsHit(claimText, hit.title ?? "", entities)) return 0;
  if (tangentialElectionYearReject(claimText, hit.title ?? "")) return 0;

  if (discourse?.primaryAnchor) {
    const anchorSet = [
      discourse.primaryAnchor,
      ...(discourse.anchors ?? []),
      ...(discourse.dominantEntities ?? []),
    ]
      .map((a) => a.toLowerCase())
      .filter((a) => a.length > 2);
    const hay = normalizeMatchHaystack(`${hit.title ?? ""} ${hit.content ?? ""}`);
  if (!anchorSet.some((anchor) => hay.includes(anchor))) return 0;
  }

  if (!hitTitleMatchesSubject(hit, claimText, entities)) return 0;

  let articleScore = scoreArticleForClaim(
    hit.title ?? "",
    hit.content ?? "",
    claimText,
    entity,
  );
  if (discourse?.primaryAnchor) {
    const anchor = discourse.primaryAnchor.toLowerCase();
    if (normalizeMatchHaystack(hit.title ?? "").includes(anchor)) {
      articleScore += 32;
    }
  }
  // Keep a title-matching main article even when the snippet omits claim years.
  if (articleScore < MIN_ARTICLE_MATCH_SCORE && !hitTitleMatchesSubject(hit, claimText, entities)) {
    return 0;
  }

  const anchors = anchorTokensForRelevance(claimText, discourse);
  if (anchors.length === 0) return articleScore / 100;
  const hay = normalizeMatchHaystack(`${hit.title ?? ""} ${hit.content ?? ""}`);
  const anchorHits = anchors.filter((token) => hay.includes(token));
  return (anchorHits.length / anchors.length) * 0.35 + (articleScore / 100) * 0.65;
}

export function filterRelevantHits(
  hits: SearchHit[],
  claimText: string,
  discourse?: DiscourseSnapshot,
  minScore = 0.2,
): SearchHit[] {
  return hits.filter((hit) => scoreHitRelevance(hit, claimText, discourse) >= minScore);
}

function rankSubjectHits(hits: SearchHit[], claimText: string): SearchHit[] {
  const entity = primaryEntityForClaim(claimText) ?? "";
  if (!entity || hits.length <= 1) return hits;
  return [...hits].sort((a, b) => {
    const aScore = scoreArticleForClaim(a.title ?? "", a.content ?? "", claimText, entity);
    const bScore = scoreArticleForClaim(b.title ?? "", b.content ?? "", claimText, entity);
    return bScore - aScore;
  });
}

function hitHasCitableSnippet(hit: SearchHit): boolean {
  const title = (hit.title ?? "").trim();
  let content = cleanWikipediaSnippet((hit.content ?? "").trim(), title);
  if (content && isSnippetFragment(content)) content = "";
  return !!(content && isMeaningfulFactText(content, title));
}

export function pickBestCitableHit(hits: SearchHit[], claimText: string): SearchHit[] {
  if (hits.length === 0) return [];
  const ranked = rankSubjectHits(hits, claimText);
  const entity = primaryEntityForClaim(claimText) ?? "";
  const chosen = ranked.find((hit) => {
    if (!hitHasCitableSnippet(hit)) return false;
    if (!entity) return true;
    const title = hit.title ?? "";
    const hay = `${title} ${hit.content ?? ""}`;
    if (titleMatchesEntityPhrase(title, entity) || phraseInHaystack(entity, hay)) return true;
    const tokens = entity.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((token) => token.length > 3);
    if (tokens.length === 0) return false;
    const normalized = hay.toLowerCase();
    return tokens.filter((token) => normalized.includes(token)).length >= Math.ceil(tokens.length / 2);
  });
  return chosen ? [chosen] : [];
}

export function pickRelevantHits(
  hits: SearchHit[],
  claimText: string,
  discourse?: DiscourseSnapshot,
): SearchHit[] {
  return pickBestCitableHit(filterRelevantHits(hits, claimText, discourse), claimText);
}