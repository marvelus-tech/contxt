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