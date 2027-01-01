import { classifyClaim, isMeaningfulFollowUp, rewriteQuestionToClaim } from "./claims.js";
import {
  claimSubjectPhrases,
  entityPhrasesToTokens,
  extractEntityPhrases,
} from "./entities.js";
import type {
  BuildPageInput,
  BuildPageResult,
  Claim,
  ClaimExtractor,
  ClaimExtractorStats,
  Fact,
  Page,
  PageBuilder,
  PageClaim,
  Researcher,
  ResearchContext,
  StageContext,
  TimelineEvent,
  Topic,
  TopicGrouper,
  TranscriptSegment,
} from "./types.js";

const stopWords = new Set([
  "a",
  "an",
  "and",
  "are",
  "for",
  "in",
  "is",
  "of",
  "on",
  "the",
  "to",
  "was",
  "were",
]);

const topicTitleJunk = new Set([
  "wonder",
  "wondering",
  "interesting",
  "species",
  "really",
  "very",
  "they",
  "them",
  "their",
  "there",
]);

export function normalizeClaim(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function contentTokens(text: string): string[] {
  return normalizeClaim(text)
    .split(" ")
    .filter((token) => token.length > 2 && !stopWords.has(token));
}

// The sentence segmenter splits after titles such as "Mr." when a capital follows.
const TRAILING_ABBREVIATION = /\b(?:Mr|Mrs|Ms|Dr|St|Sr|Jr|Gov|Sen|Rep|Gen|Lt|Col|Prof|Mt|vs)\.$/i;

const CLAUSE_VERB =
  /\b(?:is|are|was|were|has|have|had|did|dissolved|ran|lost|won)\b/i;

/** Split a merged utterance when speech recognition dropped the sentence break. */
function splitMergedUtterance(text: string): string[] {
  const parts: string[] = [];
  const pattern = /(?<=\d)\s+(?=(?:The|A|An|[A-Z][\p{L}'-]+)\b)/gu;
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    const left = text.slice(start, index).trim();
    const right = text.slice(index).trim();
    if (left && right && CLAUSE_VERB.test(left) && CLAUSE_VERB.test(right)) {
      parts.push(/[.!?]["')\]]?$/.test(left) ? left : `${left}.`);
      start = index;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) parts.push(tail);
  return parts.length ? parts : [text];
}

function joinAbbreviations(parts: string[]): string[] {
  const out: string[] = [];
  for (const part of parts.filter(Boolean)) {
    const last = out.at(-1);
    if (last !== undefined && TRAILING_ABBREVIATION.test(last)) out[out.length - 1] = `${last} ${part}`;
    else out.push(part);
  }
  return out;
}

export class HeuristicClaimExtractor implements ClaimExtractor {
  private carry = "";
  private carrySegment: TranscriptSegment | undefined;
  private nextId = 1;
  /** Last proper-noun phrase from a kept claim (for question pronoun resolution). */
  private lastEntityPhrase = "";
  private readonly sentenceSegmenter = new Intl.Segmenter("en", {
    granularity: "sentence",
  });

  async extract(
    segments: TranscriptSegment[],
    _context: StageContext,
  ): Promise<Claim[]> {
    const claims: Claim[] = [];
    for (const segment of segments) {
      // A sentence never spans two speakers. If the speaker changes, the
      // unfinished text belongs to the previous speaker and is closed out.
      if (
        this.carry &&
        this.carrySegment &&
        this.carrySegment.speaker !== segment.speaker
      ) {
        const claim = this.toClaim(this.carry, this.carrySegment);
        if (claim) claims.push(claim);
        this.carry = "";
        this.carrySegment = undefined;
      }
      const startSegment = this.carry && this.carrySegment ? this.carrySegment : segment;
      const combined = `${this.carry} ${segment.text}`.trim();
      const sentences = joinAbbreviations(
        [...this.sentenceSegmenter.segment(combined)].map(({ segment: sentence }) => sentence.trim()),
      ).flatMap((sentence) => splitMergedUtterance(sentence));
      // "Mr." looks like a sentence end, but the next segment usually finishes the name.
      const complete = sentences.filter(
        (sentence) => /[.!?]["')\]]?$/.test(sentence) && !TRAILING_ABBREVIATION.test(sentence),
      );
      this.carry =
        sentences
          .filter((sentence) => !/[.!?]["')\]]?$/.test(sentence) || TRAILING_ABBREVIATION.test(sentence))
          .at(-1) ?? "";
      this.carrySegment = this.carry ? segment : undefined;

      for (const sentence of complete) {
        const claim = this.toClaim(sentence.trim(), {
          ...segment,
          startMs: Math.min(startSegment.startMs, segment.startMs),
        });
        if (claim) claims.push(claim);
      }
    }
    return claims;
  }

  async flush(context: StageContext): Promise<Claim[]> {
    if (!this.carry) return [];
    const text = this.carry;
    const speaker = this.carrySegment?.speaker;
    this.carry = "";
    this.carrySegment = undefined;
    const claim = this.toClaim(text, {
      startMs: context.mediaTimeMs,
      endMs: context.mediaTimeMs,
      text,
      speaker,
    });
    return claim ? [claim] : [];
  }

  private readonly counts: ClaimExtractorStats = { sentences: 0, dropped: {} };

  stats(): ClaimExtractorStats {
    return { sentences: this.counts.sentences, dropped: { ...this.counts.dropped } };
  }

  private toClaim(text: string, segment: TranscriptSegment): Claim | undefined {
    this.counts.sentences += 1;
    let claimText = text;
    let derivedFromQuestion = false;
    const rewrite = rewriteQuestionToClaim(text, this.lastEntityPhrase || undefined);
    if (rewrite) {
      if ("unresolved" in rewrite) {
        this.counts.dropped["question-unresolved"] =
          (this.counts.dropped["question-unresolved"] ?? 0) + 1;
        return undefined;
      }
      claimText = rewrite.text;
      derivedFromQuestion = rewrite.derivedFromQuestion;
    }
    const verdict = classifyClaim(claimText, { moderator: segment.speakerRole === "moderator" });
    const followUp =
      derivedFromQuestion &&
      verdict.reason === "filler" &&
      isMeaningfulFollowUp(claimText);
    if (!verdict.keep && !followUp) {
      const reason = verdict.reason ?? "other";
      this.counts.dropped[reason] = (this.counts.dropped[reason] ?? 0) + 1;
      return undefined;
    }
    if (followUp) {
      verdict.keep = true;
      verdict.type = verdict.type ?? "opinion";
      verdict.checkable = false;
    }
    if (verdict.curiosity) {
      this.counts.dropped.curiosity = (this.counts.dropped.curiosity ?? 0) + 1;
    }
    const subjectLead = claimText.match(/^(.+?)\s+are\b/iu)?.[1]?.trim();
    const entities = extractEntityPhrases(claimText);
    if (subjectLead && subjectLead.split(/\s+/).length >= 2) {
      this.lastEntityPhrase = subjectLead;
    } else if (entities[0]) {
      this.lastEntityPhrase = entities[0]!;
    }
    return {
      id: `claim-${this.nextId++}`,
      text: claimText,
      normalized: normalizeClaim(claimText),
      startMs: segment.startMs,
      endMs: segment.endMs,
      ...(segment.speaker ? { speaker: segment.speaker } : {}),
      ...(segment.speakerConfidence !== undefined
        ? { speakerConfidence: segment.speakerConfidence }
        : {}),
      type: verdict.type!,
      checkable: verdict.checkable,
      ...(derivedFromQuestion ? { derivedFromQuestion: true } : {}),
    };
  }
}

const TOPIC_TITLE_MAX = 108;
const TOPIC_TITLE_CUT = 80;

const MERGE_JACCARD = 0.34;
const MERGE_JACCARD_DISJOINT = 0.4;

export class HeuristicTopicGrouper implements TopicGrouper {
  async group(claim: Claim, topics: Topic[], context?: ResearchContext): Promise<Topic> {
    const tokens = [...new Set(contentTokens(claim.text))];
    const claimPhrases = [
      ...extractEntityPhrases(claim.text),
      ...claimSubjectPhrases(claim.text),
    ];
    const claimEntities = entityPhrasesToTokens(claimPhrases);
    const specificClaim = specificTopicPhrases(claimPhrases);
    let best: { topic: Topic; score: number; topicEntities: string[] } | undefined;
    let sharedTopic: Topic | undefined;

    for (const topic of topics) {
      const union = new Set([...tokens, ...topic.tokens]);
      const overlap = tokens.filter((token) => topic.tokens.includes(token));
      const score = union.size ? overlap.length / union.size : 0;
      const topicPhrases = [
        ...extractEntityPhrases(topic.title.replace(/\s+/g, " ")),
        topic.title,
      ];
      const topicEntities = entityPhrasesToTokens(topicPhrases);
      if (specificClaim.some((phrase) => topicMentionsPhrase(topic, phrase))) {
        sharedTopic = topic;
      }
      if (!best || score > best.score) best = { topic, score, topicEntities };
    }

    const disjoint =
      !!best &&
      claimEntities.length > 0 &&
      best.topicEntities.length > 0 &&
      !claimEntities.some((t) => best!.topicEntities.includes(t));
    const mergeThreshold = disjoint ? MERGE_JACCARD_DISJOINT : MERGE_JACCARD;

    if (sharedTopic) {
      sharedTopic.claimIds.push(claim.id);
      sharedTopic.tokens = [...new Set([...sharedTopic.tokens, ...tokens])];
      if (claim.speaker) sharedTopic.speaker = sharedTopic.speaker ?? claim.speaker;
      return sharedTopic;
    }

    if (best && best.score >= mergeThreshold) {
      best.topic.claimIds.push(claim.id);
      best.topic.tokens = [...new Set([...best.topic.tokens, ...tokens])];
      if (claim.speaker) best.topic.speaker = best.topic.speaker ?? claim.speaker;
      return best.topic;
    }

    // Nearby statements can share a subject, but a different speaker needs a real topic match.
    const recent = topics[topics.length - 1];
    if (recent) {
      const shared = tokens.filter((token) => recent.tokens.includes(token) && token.length >= 5);
      const sameSpeaker = !claim.speaker || !recent.speaker || claim.speaker === recent.speaker;
      if (sameSpeaker && shared.length >= 2) {
        recent.claimIds.push(claim.id);
        recent.tokens = [...new Set([...recent.tokens, ...tokens])];
        return recent;
      }
    }

    const entityPhrases = extractEntityPhrases(claim.text).filter(
      (phrase) => usableTopicPhrase(phrase) && claim.text.includes(phrase),
    );
    const preferredTitle =
      entityPhrases.find((phrase) => /\d/.test(phrase) || phrase.split(/\s+/).length >= 2) ||
      entityPhrases[0];
    let title: string;
    if (preferredTitle && preferredTitle.length >= 3 && !weakTopicTitle(preferredTitle, claim.text)) {
      title = shortCompleteTitle(preferredTitle);
    } else {
      title = displayPageTitle("", claim.text);
    }
    const topic: Topic = {
      id: `topic-${topics.length + 1}`,
      title,
      tokens,
      claimIds: [claim.id],
      ...(claim.speaker ? { speaker: claim.speaker } : {}),
    };
    topics.push(topic);
    return topic;
  }
}

export class FixtureResearcher implements Researcher {
  private constructor(private readonly facts: Record<string, Fact[]>) {}

  static async fromFile(path: string): Promise<FixtureResearcher> {
    // Loaded only when a Node replay asks for the fixture file. The browser
    // bundle never calls this, so it does not need the filesystem.
    const { readFile } = await import("node:fs/promises");
    const parsed = JSON.parse(await readFile(path, "utf8")) as {
      facts: Record<string, Fact[]>;
    };
    return new FixtureResearcher(parsed.facts ?? {});
  }

  async research(claim: Claim, _topic?: Topic, _context?: ResearchContext): Promise<Fact[]> {
    return this.facts[claim.normalized] ?? [];
  }
}

export function isCitedFact(
  fact: Fact,
): fact is Fact & { sourceUrl: string } {
  if (!fact.sourceUrl) return false;
  try {
    const url = new URL(fact.sourceUrl);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
}

const TOPIC_STOP = new Set([
  "about", "after", "insurance", "coverage", "policy", "liberty", "mutual", "people", "their", "there",
  "would", "could", "should", "because", "really", "going", "thing", "things",
]);

function distinctiveTopicTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 5 && !TOPIC_STOP.has(token));
}

function isKnowledgeFact(fact: { provider?: string; private?: boolean }): boolean {
  return fact.provider === "knowledge" || fact.private === true;
}

/** Reuse a recent knowledge slide when the new line maps to the same page or topic. */
export function recentTopicForKnowledge(
  claimText: string,
  facts: { sourceUrl?: string | null; sourceTitle?: string; provider?: string; private?: boolean }[],
  topics: Topic[],
  pages: Map<string, { facts: { sourceUrl?: string; sourceTitle?: string; provider?: string; private?: boolean }[]; title: string; claims: { text: string }[] }>,
): Topic | undefined {
  const knowledge = facts.filter(isKnowledgeFact);
  if (!knowledge.length || !topics.length) return undefined;
  const urls = new Set(knowledge.map((fact) => fact.sourceUrl).filter((url): url is string => Boolean(url)));
  const claimTokens = new Set(distinctiveTopicTokens(claimText));
  const familyOf = (text: string) => {
    if (/\b(?:water|pipe|burst|froze|frozen|sump|sewer|leak)\b/i.test(text)) return "water";
    if (/\bbundl/i.test(text)) return "bundle";
    if (/\b(?:renters?|landlord|belongings)\b/i.test(text)) return "renters";
    if (/\b(?:righttrack|ridetrak|ride ?trak)\b/i.test(text) || /righttrack|auto-insurance\/discounts/i.test(text)) return "righttrack";
    if (/\bclaims?\b/i.test(text)) return "claims";
    if (/\b(?:roadside|towing|tow)\b/i.test(text)) return "roadside";
    return "";
  };
  const claimFamily = familyOf(`${claimText} ${knowledge.map((fact) => `${fact.sourceTitle ?? ""} ${fact.sourceUrl ?? ""}`).join(" ")}`);
  const followUp = /^(?:and|it|they|that|this|unless|although|also|as|is|are)\b/i.test(claimText.trim()) || /^[a-z]/.test(claimText.trim()) || claimText.trim().split(/\s+/).length <= 8;
  if (followUp) {
    for (const topic of [...topics].reverse()) {
      const page = pages.get(topic.id);
      if (!page?.facts.some((fact) => isKnowledgeFact(fact))) continue;
      const pageFamily = familyOf(`${page.title} ${page.claims.map((claim) => claim.text).join(" ")} ${page.facts.map((fact) => fact.sourceUrl ?? "").join(" ")}`);
      if (claimFamily && pageFamily && claimFamily === pageFamily) return topic;
      if (!claimFamily) return topic;
      break;
    }
  }
  if (claimFamily) {
    for (const topic of [...topics].reverse()) {
      const page = pages.get(topic.id);
      if (!page) continue;
      const pageFamily = familyOf(`${page.title} ${page.claims.map((claim) => claim.text).join(" ")} ${page.facts.map((fact) => fact.sourceUrl ?? "").join(" ")}`);
      if (pageFamily && pageFamily === claimFamily) return topic;
    }
  }
  for (const topic of [...topics].reverse()) {
    const page = pages.get(topic.id);
    if (page?.facts.some((fact) => fact.sourceUrl && urls.has(fact.sourceUrl))) return topic;
  }
  const recent = topics.slice(-8).reverse();
  for (const topic of recent) {
    const page = pages.get(topic.id);
    if (!page) continue;
    const pageTokens = new Set([
      ...topic.tokens,
      ...distinctiveTopicTokens(page.title),
      ...page.claims.flatMap((claim) => distinctiveTopicTokens(claim.text)),
    ]);
    const shared = [...claimTokens].filter((token) => pageTokens.has(token));
    if (shared.length >= 2) return topic;
  }
  return undefined;
}

function usableTopicPhrase(phrase: string): boolean {
  const clean = phrase.replace(/\s+/g, " ").trim();
  const words = clean.split(" ").filter(Boolean);
  if (words.length === 0 || words.length > 6 || clean.length < 3) return false;
  if (words.some((word) => /^(?:i|we|you|they|he|she|it|me|my|our|mr|mrs|ms|dr|st)\.?$/i.test(word))) {
    return false;
  }
  if (/^(?:this|that|these|those|tonight|over|here|there|since|now|did|some|and|say|but|then|we've|we're|don't|didn't|nobody|little|long|same|new|personal)$/i.test(clean)) {
    return false;
  }
  if (/'/.test(clean) && words.length === 1) return false;
  if (words.length === 1 && clean.length < 4) return false;
  if (/\b(?:came|went|put|ranks|going|because|treated|worked|seen|heard)\b/i.test(clean)) return false;
  if (words.length >= 2 && !words.every((word) => /^[A-Z0-9]/.test(word))) return false;
  if (words.length === 1 && weakTopicTitle(clean)) return false;
  return words.some((word) => /^[A-Z]/.test(word) || /\d/.test(word));
}

function weakTopicTitle(title: string, claim = ""): boolean {
  const clean = title.replace(/\s+/g, " ").trim();
  if (!clean) return true;
  if (/^(?:have|has|had|is|are|was|were|did|do|does|been|being|gone)\b/i.test(clean)) return true;
  if (/^(?:ross|american|americans|america|united|united states|people|country|bush|reagan|states|hanoi)$/i.test(clean)) return true;
  if (claim) {
    const claimClean = claim.replace(/[.!?]+$/g, "").trim();
    if (
      claimClean.length > clean.length + 8 &&
      claimClean.toLowerCase().startsWith(clean.toLowerCase())
    ) {
      return true;
    }
  }
  return false;
}

function specificTopicPhrases(phrases: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const phrase of phrases) {
    const clean = phrase.replace(/\s+/g, " ").trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    if (!(/\d/.test(clean) || clean.split(/\s+/).length >= 2)) continue;
    if (/^(?:and i|and we|can demonstrate against|understand how|kids out)$/i.test(clean)) continue;
    seen.add(key);
    out.push(clean);
  }
  out.sort((a, b) => b.length - a.length || a.localeCompare(b));
  return out;
}

function topicMentionsPhrase(topic: Topic, phrase: string): boolean {
  const want = normalizeClaim(phrase);
  if (!want) return false;
  const title = normalizeClaim(topic.title);
  const hay = ` ${title} `;
  if (hay.includes(` ${want} `)) return true;
  if (` ${want} `.includes(` ${title} `) && title.split(" ").filter(Boolean).length >= 2) return true;
  const tokens = want.split(" ").filter((token) => token.length > 1);
  return tokens.length >= 2 && tokens.every((token) => topic.tokens.includes(token) || title.includes(token));
}

const TITLE_DANGLING =
  /^(?:a|an|the|and|or|but|of|to|for|in|on|at|by|with|from|that|this|is|are|was|were|be|been|as|if|than|then|so|mr|mrs|ms|dr|st)$/i;

function dropDanglingTitle(text: string): string {
  const words = text.replace(/[,:;]+$/g, "").trim().split(/\s+/).filter(Boolean);
  while (words.length > 2 && TITLE_DANGLING.test(words[words.length - 1]!.replace(/[^A-Za-z]/g, ""))) {
    words.pop();
  }
  return words.join(" ");
}

function titleLooksUnfinished(title: string): boolean {
  const words = title.split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const last = words[words.length - 1]!.replace(/[^A-Za-z]/g, "");
  return TITLE_DANGLING.test(last) || /^(?:it|make|do|go|get|say|can|will|would|could|should|must|might|have|has|had)$/i.test(last);
}

function contentTitleWindow(text: string): string {
  const words = text.split(/\s+/).filter(Boolean);
  let best = "";
  let bestScore = -1;
  for (let start = 0; start < words.length; start += 1) {
    for (let count = 2; count <= 6 && start + count <= words.length; count += 1) {
      const slice = dropDanglingTitle(words.slice(start, start + count).join(" ").replace(/[.!?]+$/g, ""));
      if (slice.length < 8 || slice.length > TOPIC_TITLE_MAX || titleLooksUnfinished(slice)) continue;
      if (/[,:;]/.test(slice) || /against$/i.test(slice)) continue;
      if (/^(?:a|an|the|and|or|but|of|to|for|in|on|at|by|with|from|that|can|will|would|could|should)\b/i.test(slice)) continue;
      const score =
        (/\d/.test(slice) ? 4 : 0) +
        (/\bown country\b/i.test(slice) ? 8 : 0) +
        (/\b(?:demonstrate|country|wages|debt|jobs|bankruptcies|economy)\b/i.test(slice) ? 5 : 0) +
        slice.split(/\s+/).filter((word) => word.length > 3 && !TITLE_DANGLING.test(word)).length;
      if (score > bestScore) {
        bestScore = score;
        best = slice;
      }
    }
  }
  return best;
}

function shortCompleteTitle(text: string): string {
  const clean = text.replace(/[\u2014\u2013]/g, ", ").replace(/\s+/g, " ").replace(/[.!?]+$/g, "").trim();
  if (!clean) return "";
  if (clean.length <= TOPIC_TITLE_MAX) {
    const trimmed = dropDanglingTitle(clean);
    if (trimmed.length >= 8 && !titleLooksUnfinished(trimmed)) return trimmed;
    const windowed = contentTitleWindow(clean);
    if (windowed) return windowed.charAt(0).toUpperCase() + windowed.slice(1);
    return trimmed || clean;
  }
  const clauses = clean
    .split(/\s*[,:;]\s*/)
    .map((clause) => dropDanglingTitle(clause))
    .filter((clause) => clause.length >= 12 && clause.length <= TOPIC_TITLE_MAX && !titleLooksUnfinished(clause))
    .filter((clause) => !/^(?:a|an|the|and|or|but|of|to|for|in|on|at|by|with|from|when)\b/i.test(clause))
    .filter((clause) => !/^[a-z]/.test(clause));
  if (clauses[0] && clauses[1]) {
    const joined = `${clauses[0]}, ${clauses[1]}`;
    if (joined.length <= TOPIC_TITLE_MAX && !titleLooksUnfinished(joined)) return joined;
  }
  if (clauses[0] && !/^[a-z]/.test(clauses[0])) return clauses[0];
  const cut = clean.slice(0, TOPIC_TITLE_CUT);
  const at = cut.lastIndexOf(" ");
  const shortened = dropDanglingTitle(at >= 12 ? cut.slice(0, at) : cut);
  if (
    shortened.length >= 8 &&
    !titleLooksUnfinished(shortened) &&
    !/^[a-z]/.test(shortened) &&
    !/^(?:i|we|they|he|she|you)\b/i.test(shortened) &&
    shortened.length >= clean.length
  ) {
    return shortened;
  }
  const windowed = contentTitleWindow(clean);
  if (windowed) return windowed.charAt(0).toUpperCase() + windowed.slice(1);
  return shortened || clean.slice(0, TOPIC_TITLE_CUT);
}

/** Keep a short complete topic title instead of a truncated claim sentence. */
export function displayPageTitle(topicTitle: string, claimText: string): string {
  const title = topicTitle.trim();
  const claim = claimText.trim();
  if (!title || !claim) return shortCompleteTitle(title || claim);
  const words = title.split(/\s+/).filter(Boolean);
  const looksLikeSentence = /[.!?]$/.test(title) || words.length > 8;
  if (!looksLikeSentence && words.length > 0 && !weakTopicTitle(title, claim)) {
    return shortCompleteTitle(title);
  }
  const specific = extractEntityPhrases(claim)
    .filter((phrase) => usableTopicPhrase(phrase) && claim.includes(phrase))
    .sort((a, b) => b.length - a.length)[0];
  if (specific) return shortCompleteTitle(specific);
  return shortCompleteTitle(claim);
}

export function topicTitleFromClaim(claimText: string): string {
  return displayPageTitle("", claimText);
}

function knowledgeSlideTitle(facts: Fact[], topicTitle: string, claimText: string): string {
  const knowledgeTitle = facts.find((fact) => isKnowledgeFact(fact) && fact.sourceTitle)?.sourceTitle ?? "";
  if (!facts.some((fact) => isKnowledgeFact(fact))) return displayPageTitle(topicTitle, claimText);
  let cleaned = knowledgeTitle
    .replace(/\s*[|\-]\s*Liberty Mutual(?: Insurance)?\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || /^(?:liberty mutual(?: insurance)?|mutual|liberty|insurance)$/i.test(cleaned)) {
    const sourceUrl = facts.find((fact) => isKnowledgeFact(fact) && fact.sourceUrl)?.sourceUrl ?? "";
    try {
      const slug = new URL(sourceUrl).pathname.split("/").filter(Boolean).pop() ?? "";
      cleaned = slug.replace(/[-_]+/g, " ").replace(/\b[a-z]/g, (char) => char.toUpperCase()).trim();
    } catch {
      cleaned = "";
    }
  }
  if (cleaned.split(/\s+/).filter(Boolean).length >= 2) return shortCompleteTitle(cleaned);
  if (cleaned.length >= 8 && !/^(?:mutual|liberty|insurance|coverage|policy)$/i.test(cleaned)) return shortCompleteTitle(cleaned);
  const fallback = displayPageTitle(topicTitle, claimText);
  if (fallback.split(/\s+/).filter(Boolean).length >= 2 && !/^(?:liberty mutual(?: insurance)?|mutual)$/i.test(fallback)) return fallback;
  const claimTitle = shortCompleteTitle(claimText);
  if (!/^(?:liberty mutual(?: insurance)?|mutual)$/i.test(claimTitle)) return claimTitle;
  return cleaned || claimTitle;
}

function pageClaim(claim: Claim): PageClaim {
  return {
    id: claim.id,
    text: claim.text,
    startMs: claim.startMs,
    ...(claim.speaker ? { speaker: claim.speaker } : {}),
  };
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

/** Deck headings stay on the stored topic title, not a later claim on the same page. */
function deckHeadline(page: Page): string {
  const claim = (page.currentClaim ?? "").trim();
  const title = (page.title ?? "").trim();
  if (title && !title.endsWith("…")) return title;
  return claim || title;
}

/** Skip repeating the same claim under a truncated deck headline. */
function deckClaimRedundant(title: string, claim: string): boolean {
  const headline = title.trim();
  const spoken = claim.trim();
  if (!headline || !spoken) return false;
  if (spoken === headline) return true;
  const headlineStem = headline.replace(/…$/u, "").trimEnd();
  if (spoken.startsWith(headlineStem)) return true;
  return normalizeClaim(headlineStem) === normalizeClaim(spoken);
}

export class HtmlPageBuilder implements PageBuilder {
  async build(input: BuildPageInput): Promise<BuildPageResult> {
    const facts = input.facts.filter(isCitedFact);
    const page: Page = input.existingPage
      ? {
          ...input.existingPage,
          title: (() => {
            const next = knowledgeSlideTitle(input.facts, input.topic.title, input.claim.text);
            const current = input.existingPage.title;
            if (input.facts.some((fact) => isKnowledgeFact(fact)) && next.split(/\s+/).filter(Boolean).length >= 2) {
              if (current.split(/\s+/).filter(Boolean).length < 2 || current === input.claim.text || current.length > 48 || /^(?:liberty mutual(?: insurance)?|mutual)$/i.test(current)) return next;
            }
            return current.split(/\s+/).filter(Boolean).length < 2 ? next : current;
          })(),
          currentClaim: input.claim.text,
          currentSpeaker: input.claim.speaker,
          claimIds: [...input.existingPage.claimIds, input.claim.id],
          claims: [...input.existingPage.claims, pageClaim(input.claim)],
          facts: [...input.existingPage.facts, ...facts].filter(
            (fact, index, all) =>
              all.findIndex(
                (candidate) =>
                  candidate.text === fact.text &&
                  candidate.sourceUrl === fact.sourceUrl,
              ) === index,
          ),
          updatedAtMs: input.claim.endMs,
        }
      : {
          id: `page-${input.topic.id}`,
          topicId: input.topic.id,
          title: knowledgeSlideTitle(input.facts, input.topic.title, input.claim.text),
          currentClaim: input.claim.text,
          currentSpeaker: input.claim.speaker,
          claimIds: [input.claim.id],
          claims: [pageClaim(input.claim)],
          facts,
          createdAtMs: input.claim.endMs,
          updatedAtMs: input.claim.endMs,
        };
    return {
      page,
      offeredFacts: input.facts.length,
      citedFacts: facts.length,
    };
  }

  render(pages: Page[], timeline: TimelineEvent[]): string {
    const sections = pages
      .map(
        (page, index) => {
          const headline = deckHeadline(page);
          const showClaim =
            Boolean(page.currentClaim?.trim()) &&
            !deckClaimRedundant(headline, page.currentClaim);
          return `<section id="${escapeHtml(page.id)}" class="deck-page page">
  <p class="eyebrow">Topic ${index + 1} of ${pages.length}</p>
  <h1>${escapeHtml(headline)}</h1>${
    showClaim
      ? `\n  <p class="claim">${escapeHtml(page.currentClaim)}</p>`
      : ""
  }${
    page.currentSpeaker
      ? `\n  <p class="speaker">Said by ${escapeHtml(page.currentSpeaker)}</p>`
      : ""
  }${
    page.claims.length > 1
      ? `\n  <h2>Claims on this topic</h2>\n  <ol class="claims">${page.claims
          .map(
            (claim) =>
              `<li><time>${formatClock(claim.startMs)}</time> ${
                claim.speaker
                  ? `<strong>${escapeHtml(claim.speaker)}:</strong> `
                  : ""
              }${escapeHtml(claim.text)}</li>`,
          )
          .join("")}</ol>`
      : ""
  }
  <h2>Cited facts</h2>
  <ul>${page.facts
    .slice(0, 5)
    .map((fact) => {
      const meta: string[] = [];
      if (fact.publisher) meta.push(escapeHtml(fact.publisher));
      if (fact.sourceTitle && !fact.publisher) meta.push(escapeHtml(fact.sourceTitle));
      if (fact.rating) meta.push(`Rating: ${escapeHtml(fact.rating)}`);
      const metaHtml =
        meta.length > 0
          ? ` <span class="source-meta">(${meta.join(", ")})</span>`
          : "";
      const label = fact.provider === "google-fact-check" ? "Fact check" : "Source";
      return `<li>${escapeHtml(fact.text)}${metaHtml} <a href="${escapeHtml(fact.sourceUrl)}">${label}</a></li>`;
    })
    .join("")}</ul>
</section>`;
        },
      )
      .join("\n");
    const markers = timeline
      .filter((event) => event.type.startsWith("page-"))
      .map(
        (event) =>
          `<li><time>${(event.mediaMs / 1000).toFixed(1)}s</time> ${escapeHtml(event.detail)}${
            event.claim
              ? `<br><span class="said">${
                  event.speaker
                    ? `<strong>${escapeHtml(event.speaker)}:</strong> `
                    : ""
                }${escapeHtml(event.claim)}</span>`
              : ""
          }</li>`,
      )
      .join("");

    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>CNTXT | Presentation deck</title>
<link rel="icon" href="../../favicon.svg" type="image/svg+xml">
<link rel="icon" href="../../favicon.ico" sizes="32x32">
<link rel="stylesheet" href="../../shared.css">
<style>
  body.deck-shell { min-height: 100vh; font-size: 1.0625rem; line-height: 1.55; }
  .deck-main { scroll-snap-type: y mandatory; padding: 1rem 0 6rem; }
  .deck-page {
    min-height: 80vh;
    padding: 2.5rem var(--cntxt-gutter) 4rem;
    scroll-snap-align: start;
    scroll-margin-top: calc(var(--cntxt-top-h) + 0.5rem);
    max-width: var(--cntxt-measure);
    margin: 0 auto;
    box-sizing: border-box;
  }
  .deck-page h1 { font-family: var(--display); font-size: clamp(1.8rem, 4vw, 2.6rem); font-weight: 500; letter-spacing: -0.03em; margin: 0.45rem 0 0.75rem; }
  .deck-page h2 { font-size: 0.82rem; letter-spacing: 0.02em; text-transform: none; color: var(--accent); margin: 1.35rem 0 0.5rem; font-weight: 700; }
  .deck-page .claim { font-size: clamp(1.15rem, 2.5vw, 1.45rem); max-width: 42rem; line-height: 1.45; }
  .deck-page .eyebrow { display: inline-flex; font-size: 0.78rem; font-weight: 700; color: var(--accent); background: var(--accent-soft); border-radius: 999px; padding: 0.2rem 0.65rem; }
  .deck-page .speaker { color: var(--muted); font-weight: 600; margin-top: 0.35rem; }
  .deck-page ul, .deck-page ol { padding-left: 1.15rem; margin: 0.35rem 0; }
  .deck-page li { margin: 0.45rem 0; }
  .deck-page time, .deck-timeline .said { color: var(--muted); font-size: 0.92rem; }
  .deck-page a { color: #714214; }
  .deck-timeline { padding: 2rem var(--cntxt-gutter) 5rem; max-width: var(--cntxt-measure); margin: 0 auto; border-top: 1px solid var(--line); }
  .deck-timeline h1 { font-size: 1.15rem; font-weight: 650; margin-bottom: 0.85rem; }
  .deck-nav {
    position: fixed; inset: auto 0 0; z-index: 25;
    display: flex; justify-content: center; gap: 0.65rem;
    padding: 0.85rem var(--cntxt-gutter);
    border-top: 1px solid var(--line);
    background: color-mix(in srgb, var(--paper) 94%, transparent);
    backdrop-filter: blur(8px);
  }
  .deck-nav { justify-content: space-between; max-width: var(--cntxt-content-max); margin: 0 auto; left: 0; right: 0; }
  .deck-nav button { font: inherit; font-weight: 650; min-height: 2.75rem; min-width: 2.75rem; width: 2.75rem; padding: 0; border: 1px solid var(--line-strong); background: var(--surface); border-radius: 12px; cursor: pointer; box-shadow: var(--depth-1); }
  .deck-nav button:hover { background: var(--accent-soft); color: var(--accent); border-color: var(--accent); }
  .deck-back { font-size: 0.9rem; }
</style></head>
<body class="cntxt-shell deck-shell">
<header class="cntxt-top">
  <div class="cntxt-top__inner">
    <a class="cntxt-brand" href="../../"><img class="cntxt-brand__mark" src="../../favicon.svg" alt="">CNTXT</a>
    <nav aria-label="Deck">
      <ul class="cntxt-top__nav">
        <li><a class="cntxt-link deck-back" href="index.html">← Workspace</a></li>
      </ul>
    </nav>
  </div>
</header>
<main class="cntxt-main deck-main">${sections || '<section class="deck-page page"><h1>No topics yet</h1></section>'}
<section class="deck-timeline timeline" aria-labelledby="timeline-heading"><h1 id="timeline-heading">Chronological timeline</h1><ol>${markers}</ol></section></main>
<nav class="deck-nav" aria-label="Slide navigation"><button type="button" class="icon-btn" id="deck-prev" aria-label="Previous insight" title="Previous insight">‹</button><button type="button" class="icon-btn" id="deck-next" aria-label="Next insight" title="Next insight">›</button></nav>
<script>const pages=[...document.querySelectorAll(".deck-page")];let current=0;function activeIndex(){const probe=window.scrollY+window.innerHeight*0.38;let idx=0,dist=Infinity;pages.forEach((el,i)=>{const d=Math.abs(el.offsetTop-probe);if(d<dist){dist=d;idx=i;}});return idx;}function move(step){current=Math.max(0,Math.min(pages.length-1,current+step));const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;pages[current]?.scrollIntoView({behavior:reduced?"auto":"smooth",block:"start"});}document.getElementById("deck-prev")?.addEventListener("click",()=>move(-1));document.getElementById("deck-next")?.addEventListener("click",()=>move(1));document.addEventListener("keydown",(e)=>{if(e.key==="ArrowRight"||e.key==="PageDown"||e.key===" "){e.preventDefault();move(1);}if(e.key==="ArrowLeft"||e.key==="PageUp"){e.preventDefault();move(-1);}});window.addEventListener("scroll",()=>{current=activeIndex();},{passive:true});const rawHash=location.hash.slice(1);if(rawHash){const id=decodeURIComponent(rawHash);const target=document.getElementById(id);if(target&&pages.includes(target)){current=pages.indexOf(target);requestAnimationFrame(()=>target.scrollIntoView({behavior:"auto",block:"start"}));}}</script>
</body></html>`;
  }
}
