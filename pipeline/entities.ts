/** Proper-noun phrases for search, relevance, and topic grouping. */

const COMMA_PLACE =
  /\b[A-Z][\p{L}\p{N}'-]*(?:\s+[A-Z][\p{L}\p{N}'-]*)*,\s*(?:Ontario|California|Texas|Florida|New York|Alaska|Hawaii|Quebec|British Columbia)\b/gu;

function normalizePhrase(phrase: string): string {
  return phrase.replace(/\s+/g, " ").trim();
}

/** Capitalized token (allows apostrophe hyphens). */
const CAP_TOKEN = "[A-Z][\\p{L}\\p{N}'-]*";

export function extractEntityPhrases(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw: string) => {
    const phrase = normalizePhrase(raw);
    const key = phrase.toLowerCase();
    if (phrase.length < 2 || seen.has(key)) return;
    seen.add(key);
    out.push(phrase);
  };

  for (const match of text.matchAll(
    /\bLake\s+(?:[A-Z][\p{L}\p{N}'-]*(?:\s+[A-Z][\p{L}\p{N}'-]*)*)/gu,
  )) {
    add(match[0]!);
  }

  for (const match of text.matchAll(COMMA_PLACE)) {
    add(match[0]!);
  }

  for (const match of text.matchAll(new RegExp(`\\b${CAP_TOKEN}(?:\\s+${CAP_TOKEN})+`, "gu"))) {
    add(match[0]!);
  }

  for (const match of text.matchAll(new RegExp(`\\b${CAP_TOKEN}`, "gu"))) {
    const word = match[0]!;
    if (/^(?:I|We|The|A|An|And|Or|But|In|On|At|To|For|Of|Is|Are|Was|Were|It|They|He|She|You|Your|Our|My|Mr|Mrs|Ms|Dr|St|US|U\.S\.)$/i.test(word)) {
      continue;
    }
    add(word);
  }

  // Keep numbered names together so "Apollo 11" does not collapse to "Apollo".
  const numberWord = [...WRITTEN_NUMBER_WORDS].join("|");
  const numbered = new RegExp(
    `\\b(${CAP_TOKEN}(?:\\s+${CAP_TOKEN})*)\\s+(\\d{1,3}|${numberWord})\\b`,
    "gu",
  );
  for (const match of text.matchAll(numbered)) {
    const name = match[1]!;
    const rawNumber = match[2]!;
    if (/^(?:1\d{3}|20\d{2})$/.test(rawNumber)) continue;
    const digits = writtenNumberToDigits(rawNumber);
    add(`${name} ${digits ?? rawNumber}`);
    if (digits && digits !== rawNumber) add(`${name} ${rawNumber}`);
  }

  out.sort((a, b) => b.length - a.length || a.localeCompare(b));
  return out;
}

const WRITTEN_NUMBER_WORDS = new Set([
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
  "hundred",
  "thousand",
]);

const LOWER_SUBJECT_LOW_QUALITY = new Set([
  "interesting",
  "located",
  "supplied",
  "approved",
  "resilience",
  "council",
  "city",
  "they",
  "them",
  "their",
  "there",
  "where",
  "when",
  "what",
  "which",
  "many",
  "much",
  "more",
  "most",
  "very",
  "also",
  "just",
  "like",
  "over",
  "under",
  "into",
  "onto",
  "than",
  "then",
  "reached",
  "dissolved",
  "released",
  "became",
  "contains",
  "ran",
  "were",
  "was",
  "are",
  "is",
]);

function extractLowercaseSubjectPhrases(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const tailRx =
    /^(?:\d+\s+)?(?:dollars|years|percent|people|students|citizens|voters|points)\b|\b(?:billion|million|trillion|thousand)\s+dollars\b/i;
  const pushTitled = (words: string[]) => {
    if (words.length < 2) return;
    if (words.some((w) => ENTITY_PHRASE_STOP.has(w))) return;
    if (words.some((w) => WRITTEN_NUMBER_WORDS.has(w))) return;
    if (words.every((w) => LOWER_SUBJECT_LOW_QUALITY.has(w))) return;
    if (words.filter((w) => !LOWER_SUBJECT_LOW_QUALITY.has(w)).length < 2) return;
    const titled = words
      .map((w) => (w.length > 0 ? `${w[0]!.toUpperCase()}${w.slice(1)}` : w))
      .join(" ");
    const key = titled.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(titled);
  };

  for (const match of text.matchAll(/\b([a-z][\p{L}']{2,}(?:\s+[a-z][\p{L}']{2,}){1,2})\b/gu)) {
    const raw = match[1]!.trim();
    if (tailRx.test(raw)) continue;
    let words = raw.split(/\s+/).filter(Boolean);
    if (words.length < 2) continue;
    if (words.length >= 3 && LOWER_SUBJECT_LOW_QUALITY.has(words.at(-1)!)) {
      pushTitled(words.slice(0, -1));
      words = words.slice(0, -1);
    }
    if (words.length >= 3 && LOWER_SUBJECT_LOW_QUALITY.has(words.at(-1)!)) continue;
    pushTitled(words);
  }
  out.sort((a, b) => b.length - a.length || a.localeCompare(b));
  return out;
}

const ENTITY_PHRASE_STOP = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "they",
  "were",
  "was",
  "are",
  "have",
  "has",
  "had",
  "into",
  "over",
  "about",
  "after",
  "before",
  "when",
  "where",
  "which",
  "while",
  "very",
  "also",
  "just",
  "some",
  "such",
  "than",
  "then",
  "them",
  "their",
  "there",
  "these",
  "those",
  "been",
  "being",
  "would",
  "could",
  "should",
  "does",
  "did",
  "not",
  "you",
  "your",
  "is",
  "in",
  "on",
  "at",
  "to",
  "of",
  "a",
  "an",
  "as",
  "by",
  "or",
  "if",
  "it",
  "its",
  "he",
  "she",
  "his",
  "her",
]);

function isPlausibleSubjectPhrase(phrase: string): boolean {
  const stripped = phrase.replace(/^The\s+/i, "").trim();
  const words = stripped.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  const stopCount = words.filter((w) => ENTITY_PHRASE_STOP.has(w)).length;
  if (stopCount === words.length) return false;
  if (words.length < 2 && stopCount > 0) return false;
  if (words.length >= 2 && stopCount / words.length > 0.5) return false;
  return true;
}

const SUBJECT_VERB =
  /\b(?:is|are|was|were|am|been|being|has|have|had|does|do|did|won|win|wins|became|become|becomes|contains|contain|contained|released|releases|release|played|plays|play|painted|paints|paint|flows|flow|flowed|ran|run|runs|dissolved|dissolves|dissolve|used|uses|known|made|make|makes|served|serve|serves|founded|wrote|write|writes|built|build|builds|created|create|creates|invented|discovered|led|leads|ruled|died|lived|lives|moved|joined|started|began|ended|signed|passed|elected|named|called|located|lies|stands|covers|includes|belongs|orbits|converted|convert|converts)\b/i;

function writtenNumberToDigits(raw: string): string | undefined {
  const key = raw.toLowerCase();
  const small: Record<string, number> = {
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
    eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
    fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
    nineteen: 19, twenty: 20,
  };
  if (key in small) return String(small[key]);
  if (/^\d{1,4}$/.test(raw)) return raw;
  return undefined;
}

function stripClaimLead(claimText: string): string {
  return claimText
    .replace(/^\s*(?:i|we)\s+wonder(?:ing)?\s+(?:if|whether|about)?\s*/i, "")
    .replace(/^\s*(?:if|whether)\s+/i, "")
    .replace(/[.?!]["')\]]?\s*$/u, "")
    .trim();
}

function titleCasePhrase(phrase: string): string {
  return phrase.replace(/\S+/g, (word) =>
    word.length === 0 ? word : `${word[0]!.toUpperCase()}${word.slice(1)}`,
  );
}

/**
 * Grammatical subject of a spoken claim, including lowercase transcription
 * and common-noun subjects ("the federal budget deficit was...").
 */
export function grammaticalSubjectPhrase(claimText: string): string | undefined {
  const base = stripClaimLead(claimText);
  if (!base) return undefined;
  const verb = SUBJECT_VERB.exec(base);
  let nounPhrase = (verb ? base.slice(0, verb.index) : base).trim();
  // Drop a leading date so "In 1992 the federal budget deficit" resolves to the subject.
  nounPhrase = nounPhrase
    .replace(/^(?:in|on|by|during)\s+['\u2019]?\d{1,4}\s*,?\s+/i, "")
    .replace(/^(?:the|a|an)\s+/i, "")
    .replace(/[,:;]+$/g, "")
    .trim();
  if (!nounPhrase) return claimSubjectPhrases(claimText)[0];
  if (nounPhrase.split(/\s+/).length > 8) return claimSubjectPhrases(claimText)[0] ?? nounPhrase;
  // "which is taking place ... Washington University" is not about the word "which".
  if (/^(?:which|who|whom|whose|what)$/i.test(nounPhrase)) {
    const named = claimSubjectPhrases(claimText)[0];
    if (named) return named;
  }
  return nounPhrase;
}

/** Title-lookup candidates: subject first, then shorter prefixes and other noun phrases. */
export function subjectLookupPhrases(claimText: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw: string | undefined) => {
    const phrase = (raw ?? "").replace(/\s+/g, " ").trim();
    if (phrase.length < 2) return;
    if (/^(?:which|who|whom|whose|what)$/i.test(phrase)) return;
    const key = phrase.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(phrase);
    const titled = titleCasePhrase(phrase);
    if (!seen.has(titled.toLowerCase())) {
      seen.add(titled.toLowerCase());
      out.push(titled);
    }
  };
  const subject = grammaticalSubjectPhrase(claimText);
  const entities = extractEntityPhrases(stripClaimLead(claimText));
  // Numbered names such as "Apollo 11" beat a shorter homonym such as "Apollo".
  for (const phrase of entities) {
    if (/\b\d{1,3}\b/.test(phrase)) add(phrase);
  }
  add(subject);
  if (subject) {
    const words = subject.split(/\s+/).filter(Boolean);
    for (let n = words.length - 1; n >= 2; n -= 1) add(words.slice(0, n).join(" "));
  }
  // Capitalized names/places help with questions rewritten into claims.
  // Skip lowercase n-grams such as "popular programming language".
  for (const phrase of entities) add(phrase);
  return out;
}

/** Entity phrases for relevance, including spoken subjects missed by capitalization. */
export function claimSubjectPhrases(claimText: string): string[] {
  const base = claimText
    .replace(/^\s*(?:i|we)\s+wonder(?:ing)?\s*/i, "")
    .replace(/\?["')\]]?\s*$/i, "")
    .trim();
  const capitalized = extractEntityPhrases(base).filter(isPlausibleSubjectPhrase);
  const lowercase = extractLowercaseSubjectPhrases(base).filter(isPlausibleSubjectPhrase);
  const seen = new Set(capitalized.map((p) => p.toLowerCase()));
  const merged = [...capitalized];
  for (const phrase of lowercase) {
    if (!seen.has(phrase.toLowerCase())) {
      seen.add(phrase.toLowerCase());
      merged.push(phrase);
    }
  }
  merged.sort((a, b) => b.length - a.length || a.localeCompare(b));
  return merged;
}

export function entityPhrasesToTokens(phrases: string[]): string[] {
  const tokens = new Set<string>();
  for (const phrase of phrases) {
    for (const part of phrase.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
      if (part.length > 1) tokens.add(part);
    }
  }
  return [...tokens];
}