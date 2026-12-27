import { matchTokens } from "./claims.js";
import { digitizeNumbers } from "./numbers.js";
import { claimSubjectPhrases, extractEntityPhrases } from "./entities.js";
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
    (token) => !QUERY_STOP.has(token) && !isMegaDigitToken(token),
  );
  for (const scale of scaleWordsFromText(text)) {
    if (!tokens.includes(scale)) tokens.push(scale);
  }
  return tokens;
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
  const rawParts = phrase
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((p) => p.length > 1);
  const parts = rawParts[0] === "the" ? rawParts.slice(1) : rawParts;
  if (parts.length === 0) return false;
  return parts.every((part) => normTitle.includes(part));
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
    const parts = stripped.split(/\s+/).filter(Boolean);
    if (parts.length < 2) return false;
    return parts.every((part) => /^[A-Z\p{L}]/u.test(part));
  });
}

/** Policy or foreign-relations titles when the claim is about a named officeholder. */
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
    /\b(?:act|policy|relations|treaty|agreement|sanctions)\b/i.test(hitTitle) ||
    /\b(?:hong kong|taiwan|embargo)\b/i.test(title);
  if (!looksLikePolicy) return false;
  const primary = people[0]!;
  const nameParts = primary
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((p) => p.length > 2);
  const surname = nameParts.at(-1);
  if (surname && title.includes(surname)) return false;
  if (nameParts.some((part) => title.includes(part))) return false;
  return true;
}

/** Wikipedia hits must be about the spoken subject, not a year or tangential protocol. */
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

function subjectEntitiesForMatch(claimText: string, entities: string[]): string[] {
  const people = personEntityPhrases(entities);
  if (
    people.length > 0 &&
    /\b(?:president|presidency|governor|senator|candidate|independent|election)\b/i.test(claimText)
  ) {
    return people;
  }
  return entities.filter((e) => e.split(/\s+/).length >= 2 && !isGenericGeoEntity(e));
}

function hitTitleMatchesSubject(hit: SearchHit, claimText: string, entities: string[]): boolean {
  const multi = subjectEntitiesForMatch(claimText, entities);
  const singles = entities
    .map((e) => e.replace(/^The\s+/i, "").trim())
    .filter((e) => e.split(/\s+/).length === 1 && e.length > 3 && !isGenericGeoEntity(e));
  if (multi.length === 0 && singles.length > 0) {
    const hay = normalizeHaystack(hit.title ?? "");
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
  const titleNorm = normalizeHaystack(title);
  if (multi.some((phrase) => phraseInTitle(phrase, title))) return true;

  const primary = multi[0]!;
  const primaryParts = primary
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((p) => p.length > 2);
  if (primaryParts.length >= 2 && primaryParts.every((part) => titleNorm.includes(part))) {
    return true;
  }

  const last = primaryParts.at(-1);
  const first = primaryParts[0];
  if (last && first && titleNorm.includes(last) && titleNorm.includes(first)) {
    return true;
  }

  if (/\b(?:protocol|treaty|accord|agreement)\b/i.test(title)) {
    const primary = multi[0]!;
    const parts = primary
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((p) => p.length > 2);
    if (parts.length >= 2 && !parts.every((part) => titleNorm.includes(part))) {
      return false;
    }
  }

  const bodyHay = normalizeHaystack(`${title} ${hit.content ?? ""}`);
  if (
    multi.some((phrase) => {
      const parts = phrase
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((p) => p.length > 2);
      return parts.length >= 2 && parts.every((part) => bodyHay.includes(part));
    })
  ) {
    return true;
  }

  return false;
}

/** Spoken "George Bush" in the early 1990s must not match George W. Bush pages. */
function wrongGeorgeBushRejectsHit(claimText: string, hitTitle: string): boolean {
  if (!/\bgeorge\b/i.test(claimText) || !/\bbush\b/i.test(claimText)) return false;
  if (!/\b(?:president|presidency)\b/i.test(claimText)) return false;
  const title = hitTitle.trim().toLowerCase();
  const hwEra =
    /\b199[0-3]\b/.test(claimText) ||
    /\b1989\b/.test(claimText) ||
    /\b41st\b/i.test(claimText);
  if (!hwEra) return false;
  if (title === "george w. bush" || title.startsWith("george w. bush ")) return true;
  if (title.includes("george w. bush") && !title.includes("h. w")) return true;
  return false;
}

function genericOfficeRejectsHit(claimText: string, hitTitle: string): boolean {
  const title = hitTitle.trim().toLowerCase();
  if (title === "president of the united states" || title === "list of presidents of the united states") {
    return /\b(?:george|bill|barack|donald|joe|ronald|jimmy|gerald|richard|john|lyndon)\s+\w+/i.test(
      claimText,
    );
  }
  return false;
}

/** Event or episode articles when the claim is about the subject in general. */
function tangentialElectionRejectsHit(claimText: string, hitTitle: string): boolean {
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
    if (!titleYears.some((year) => claimYears.some((cy) => cy === year))) return true;
  }
  return false;
}

function landmarkSubjectRejectsHit(claimText: string, hitTitle: string, entities: string[]): boolean {
  const landmark = entities.find((e) =>
    /\b(?:tower|reef|bridge|monument|pyramid|statue|cathedral|palace|barrier)\b/i.test(e),
  );
  if (!landmark) return false;
  const parts = landmark
    .toLowerCase()
    .replace(/^the\s+/, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((p) => p.length > 2);
  const title = hitTitle.toLowerCase();
  return !parts.every((part) => title.includes(part));
}

function derivativeTopicRejectsHit(claimText: string, hitTitle: string, entities: string[]): boolean {
  const title = hitTitle.toLowerCase();
  const claim = claimText.toLowerCase();
  if (/\bcoffee\b/.test(claim) && /\bcaffeine\b/.test(claim) && title.includes("coffee bean")) {
    return true;
  }
  if (
    /\bapple\b/.test(claim) &&
    /\b(?:iphone|ipad|mac|released)\b/.test(claim) &&
    title === "apple"
  ) {
    return true;
  }
  if (/\b fc$/i.test(hitTitle) && /\b(?:tower|reef|bridge|monument)\b/i.test(claim)) {
    return true;
  }
  return false;
}

function presidencySubarticleRejectsHit(claimText: string, hitTitle: string): boolean {
  if (!/^presidency of\b/i.test(hitTitle.trim())) return false;
  if (/\bpresidency of\b/i.test(claimText)) return false;
  return /\b(?:president|became|served|term|election)\b/i.test(claimText);
}

function tangentialEpisodeRejectsHit(
  claimText: string,
  hitTitle: string,
  entities: string[],
): boolean {
  const people = personEntityPhrases(entities);
  const multi =
    people[0] ??
    entities.find((e) => e.split(/\s+/).length >= 2 && !isGenericGeoEntity(e.replace(/^The\s+/i, "")));
  if (!multi) return false;
  const title = hitTitle.toLowerCase();
  const episodeRx =
    /\b(?:incident|vomiting|scandal|affair|meme|hoax|gaffe|controversy|attempt|assassination)\b/i;
  if (!episodeRx.test(hitTitle) || episodeRx.test(claimText)) return false;
  const parts = multi
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((p) => p.length > 2);
  const surname = parts.at(-1);
  if (!surname || !title.includes(surname)) return false;
  if (/\b(?:presidency of|presidential campaign|presidential election)\b/i.test(hitTitle)) return false;
  return true;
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
function entitiesForClaim(claimText: string): string[] {
  return claimSubjectPhrases(claimText);
}

export function scoreHitRelevance(
  hit: SearchHit,
  claimText: string,
  discourse?: DiscourseSnapshot,
): number {
  const entities = entitiesForClaim(claimText);
  if (wrongGeorgeBushRejectsHit(claimText, hit.title ?? "")) return 0;
  if (/^list of\b/i.test((hit.title ?? "").trim()) && !/\blist of\b/i.test(claimText)) return 0;
  if (genericOfficeRejectsHit(claimText, hit.title ?? "")) return 0;
  if (homonymRejectsHit(claimText, hit.title ?? "", entities)) return 0;
  if (tangentialPolicyRejectsHit(claimText, hit.title ?? "", entities)) return 0;
  if (surnameOnlyInstitutionRejectsHit(claimText, hit.title ?? "", entities)) return 0;
  if (tangentialEpisodeRejectsHit(claimText, hit.title ?? "", entities)) return 0;
  if (tangentialElectionRejectsHit(claimText, hit.title ?? "")) return 0;
  if (landmarkSubjectRejectsHit(claimText, hit.title ?? "", entities)) return 0;
  if (derivativeTopicRejectsHit(claimText, hit.title ?? "", entities)) return 0;
  if (presidencySubarticleRejectsHit(claimText, hit.title ?? "")) return 0;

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
      if (parts.length >= 2) {
        const matched = parts.filter((part) => haystack.includes(part));
        if (matched.length === parts.length) return true;
        const focus = parts.filter((part) => !/^(?:black|brown|white|the)$/i.test(part));
        if (focus.length >= 2) {
          const focusHits = focus.filter((part) => haystack.includes(part));
          return focusHits.length >= Math.min(focus.length, 2);
        }
        return matched.length >= Math.ceil(parts.length / 2);
      }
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
  const entities = entitiesForClaim(claimText);
  const entityCount = entities.length;
  const threshold = entityCount >= 2 ? Math.max(minScore, 0.35) : minScore;
  return hits.filter((hit) => {
    if (scoreHitRelevance(hit, claimText, discourse) < threshold) return false;
    return hitTitleMatchesSubject(hit, claimText, entities);
  });
}

function claimSpecificityBoost(claimText: string, title: string): number {
  const lowerTitle = title.toLowerCase();
  const claim = claimText.toLowerCase();
  let boost = 0;
  if (/\bdissolv/.test(claim) && /\bdissolution\b/.test(lowerTitle)) boost -= 6;
  if (/\bindependent\b/.test(claim) && /\b(?:independent|campaign|election)\b/.test(lowerTitle)) {
    boost -= 4;
  }
  if (/\bdeficit\b/.test(claim) && /\b(?:budget|deficit|fiscal)\b/.test(lowerTitle)) boost -= 4;
  const spokenYears = digitizeNumbers(claimText).match(/\b(?:19|20)\d{2}\b/g) ?? [];
  if (
    /\b(?:election|campaign|candidate|independent|\bran\b)/i.test(claim) &&
    spokenYears.length > 0 &&
    /\bpresidential (?:campaign|election)\b/i.test(lowerTitle)
  ) {
    const titleYears = lowerTitle.match(/\b(?:19|20)\d{2}\b/g) ?? [];
    if (titleYears.some((year) => spokenYears.some((cy) => cy === year))) boost -= 12;
  }
  if (/^presidency of\b/i.test(lowerTitle) && !/\bpresidency of\b/i.test(claim)) boost += 10;
  if (/\bincident\b/.test(lowerTitle) && !/\bincident\b/.test(claim)) boost += 12;
  if (/\bvomit/.test(lowerTitle) && !/\bvomit/.test(claim)) boost += 15;
  if (
    /\b(?:cabinet of|government of|ministry of|economy of)\b/i.test(title) &&
    !/\b(?:cabinet|ministry|government)\b/i.test(claim)
  ) {
    boost += 9;
  }
  const claimYears = digitizeNumbers(claimText).match(/\b(?:19|20)\d{2}\b/g) ?? [];
  if (claimYears.length > 0) {
    const titleYears = title.match(/\b(?:19|20)\d{2}\b/g) ?? [];
    if (titleYears.length > 0 && !titleYears.some((year) => claimYears.some((cy) => cy === year))) {
      boost += 10;
    }
  }
  return boost;
}

/** Prefer strict matches; allow a single strong Wikipedia hit when anchors would otherwise fail. */
function rankSubjectHits(hits: SearchHit[], claimText: string): SearchHit[] {
  const entities = entitiesForClaim(claimText).filter((e) => e.split(/\s+/).length >= 2);
  const primary =
    entities.find((e) => !isGenericGeoEntity(e.replace(/^The\s+/i, ""))) ??
    entities.find((e) => !isGenericGeoEntity(e)) ??
    entities[0];
  if (!primary || hits.length <= 1) return hits;
  const normPrimary = normalizeHaystack(primary.replace(/^The\s+/i, ""));
  return [...hits].sort((a, b) => {
    const aTitle = normalizeHaystack(a.title ?? "");
    const bTitle = normalizeHaystack(b.title ?? "");
    const score = (title: string) => {
      let s = 0;
      if (title === normPrimary) s = 0;
      else if (title.startsWith(`${normPrimary} `) || title.startsWith(`${normPrimary},`)) s = 1;
      else if (title.includes(normPrimary)) s = 2 + title.length / 100;
      else s = 10 + title.length / 100;
      s += claimSpecificityBoost(claimText, title);
      return s;
    };
    return score(aTitle) - score(bTitle);
  });
}

export function pickRelevantHits(
  hits: SearchHit[],
  claimText: string,
  discourse?: DiscourseSnapshot,
): SearchHit[] {
  const strict = filterRelevantHits(hits, claimText, discourse);
  if (strict.length > 0) return rankSubjectHits(strict, claimText);
  if (hits.length === 0) return [];

  const multiEntities = entitiesForClaim(claimText).filter(
    (phrase) => phrase.split(/\s+/).length >= 2,
  );
  for (const hit of hits) {
    const title = hit.title ?? "";
    if (!hitTitleMatchesSubject(hit, claimText, entitiesForClaim(claimText))) continue;
    if (multiEntities.some((phrase) => phraseInTitle(phrase, title))) {
      return [hit];
    }
  }

  return [];
}