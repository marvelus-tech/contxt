/**
 * Wikipedia snippet and UI copy: keep full sentences, not fragments after abbreviations.
 */

const TRAILING_ABBREVIATION =
  /\b(?:Mr|Mrs|Ms|Dr|St|Sr|Jr|Gov|Sen|Rep|Gen|Lt|Col|Prof|Mt|vs|etc|No|Vol|Fig|Dept|Inc|Ltd|Corp|Co|D\.C|U\.S|U\.K|H\.W|U\.S\.A)\.$/i;

const TRAILING_INITIAL = /\b[A-Z]\.$/;

function joinAbbreviationParts(parts: string[]): string[] {
  const out: string[] = [];
  for (const part of parts.filter(Boolean)) {
    const last = out.at(-1);
    if (
      last !== undefined &&
      (TRAILING_ABBREVIATION.test(last.trim()) || TRAILING_INITIAL.test(last.trim()))
    ) {
      out[out.length - 1] = `${last} ${part}`;
    } else {
      out.push(part);
    }
  }
  return out;
}

let sentenceSegmenter: Intl.Segmenter | undefined;

function splitSentences(text: string): string[] {
  sentenceSegmenter ??= new Intl.Segmenter("en", { granularity: "sentence" });
  const parts = [...sentenceSegmenter.segment(text)].map(({ segment }) => segment.trim());
  return joinAbbreviationParts(parts);
}

function normalizeSnippetInput(content: string): string {
  return content
    .replace(/^(\.\.\.|…)+\s*/u, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Sentence is too short or clearly truncated (e.g. "Fight.", "revenues of the U."). */
export function isSnippetFragment(sentence: string): boolean {
  const t = sentence.trim();
  if (!t) return true;
  const body = t.replace(/[.!?]["')\]]?$/u, "").trim();
  if (!body) return true;
  if (/\b(?:[A-Z]\.){1,4}[A-Za-z]?$/u.test(body)) return true;
  if (/\b(?:U\.S|H\.W|U\.K|D\.C)\.?$/iu.test(body)) return true;
  const words = body.split(/\s+/).filter(Boolean);
  if (words.length === 1) {
    const word = words[0]!;
    if (word.length < 10 && /^[A-Z][a-z]*\.?$/u.test(word)) return true;
  }
  if (words.length <= 2 && body.length < 18) return true;
  const last = words.at(-1) ?? "";
  if (/^[A-Z]\.?$/u.test(last)) return true;
  if (body.length < 12 && !/[.!?]["')\]]?$/u.test(t)) return true;
  return false;
}

const DANGLING_PRONOUN = /^(?:He|She|They|It|This|That|These|Those|His|Her|Their)\b/;

function sentenceEndsComplete(sentence: string): boolean {
  return /[.!?]["')\]]?$/u.test(sentence.trim());
}

function hintTokens(hint: string | undefined): string[] {
  if (!hint) return [];
  return hint
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length > 3);
}

/** Best single sentence for citation UI; skips pronoun-led and truncated lines. */
export function pickBestCitationSentence(text: string, subjectHint?: string): string {
  const normalized = normalizeSnippetInput(text);
  if (!normalized) return "";
  const hints = hintTokens(subjectHint);
  const sentences = splitSentences(normalized);
  let best = "";
  let bestScore = -1;
  for (const raw of sentences) {
    const sentence = raw.trim();
    if (!sentence || isSnippetFragment(sentence)) continue;
    if (DANGLING_PRONOUN.test(sentence)) continue;
    if (!sentenceEndsComplete(sentence)) continue;
    const lower = sentence.toLowerCase();
    let score = Math.min(sentence.length, 220);
    for (const token of hints) {
      if (lower.includes(token)) score += 40;
    }
    const primaryHint = hints[0];
    if (primaryHint && (lower.startsWith(primaryHint) || lower.includes(`${primaryHint} `))) {
      score += 60;
    }
    if (score > bestScore) {
      bestScore = score;
      best = sentence;
    }
  }
  if (best) return best;
  for (const sentence of sentences) {
    if (!isSnippetFragment(sentence) && sentenceEndsComplete(sentence.trim())) {
      return sentence.trim();
    }
  }
  return sentences[0]?.trim() ?? normalized;
}

export function firstCompleteSentence(text: string): string {
  return pickBestCitationSentence(text);
}

/** Pick one or more sentences from Wikipedia search snippet text. */
export function cleanWikipediaSnippet(content: string, subjectHint?: string): string {
  const normalized = normalizeSnippetInput(content);
  if (!normalized) return "";
  const best = pickBestCitationSentence(normalized, subjectHint);
  if (best) return best;
  return normalized;
}

/** Citation body must be a real sentence, not a title echo or search fragment. */
export function isMeaningfulFactText(text: string, sourceTitle?: string): boolean {
  const t = text.trim();
  if (!t || isSnippetFragment(t)) return false;
  const title = (sourceTitle ?? "").trim();
  if (title && t.toLowerCase() === title.toLowerCase()) return false;
  const words = t.replace(/[.!?]["')\]]?$/u, "").split(/\s+/).filter(Boolean);
  if (words.length < 4) return false;
  return true;
}