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

/** Entity phrases for relevance, including spoken subjects missed by capitalization. */
export function claimSubjectPhrases(claimText: string): string[] {
  const base = claimText
    .replace(/^\s*(?:i|we)\s+wonder(?:ing)?\s*/i, "")
    .replace(/\?["')\]]?\s*$/i, "")
    .trim();
  const phrases = extractEntityPhrases(base);
  if (/\b(black widow)(?:\s+spiders?)?\b/i.test(base)) {
    if (!phrases.some((p) => /black widow/i.test(p))) phrases.unshift("Black Widow");
  }
  return phrases;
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