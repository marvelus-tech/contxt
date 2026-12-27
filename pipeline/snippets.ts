/**
 * Wikipedia snippet and UI copy: keep full sentences, not fragments after abbreviations.
 */

import {
  claimTokenOverlap,
  salienceTokensFromClaim,
  yearsInText,
} from "./article-match.js";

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
    .filter((t) => t.length > 2);
}

function scoreSentenceForClaim(
  sentence: string,
  index: number,
  claimContext: string | undefined,
  hints: string[],
): number {
  const claim = claimContext ?? "";
  const lower = sentence.toLowerCase();
  let score = claimTokenOverlap(claim, sentence) * 120;
  const claimYears = yearsInText(claim);
  const sentenceYears = yearsInText(sentence);
  if (claimYears.length > 0 && sentenceYears.length > 0) {
    score += claimYears.filter((y) => sentenceYears.includes(y)).length * 25;
  }
  for (const token of salienceTokensFromClaim(claim)) {
    if (token.length > 3 && lower.includes(token)) score += 8;
  }
  for (const token of hints) {
    if (lower.includes(token)) score += 12;
  }
  score -= index * 10;
  if (index === 0) score += 8;
  return score;
}

/** Best single sentence for citation UI; skips pronoun-led and truncated lines. */
export function pickBestCitationSentence(
  text: string,
  subjectHint?: string,
  claimContext?: string,
): string {
  const normalized = normalizeSnippetInput(text);
  if (!normalized) return "";
  const hints = hintTokens(subjectHint);
  const sentences = splitSentences(normalized);
  let best = "";
  let bestScore = -1;
  sentences.forEach((raw, index) => {
    const sentence = raw.trim();
    if (!sentence || isSnippetFragment(sentence)) return;
    if (!sentenceEndsComplete(sentence)) return;
    const overlap = claimContext ? claimTokenOverlap(claimContext, sentence) : 0;
    if (DANGLING_PRONOUN.test(sentence) && overlap < 0.18) return;
    if (hints.length > 0) {
      const anchorHit = hints.some((token) => sentence.toLowerCase().includes(token));
      if (!anchorHit) return;
    }
    const score = scoreSentenceForClaim(sentence, index, claimContext, hints);
    if (score > bestScore) {
      bestScore = score;
      best = sentence;
    }
  });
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
  if (/^"[^"]{1,48}"\.?$/.test(t)) return false;
  if (/\bin Film\\?"/i.test(t) || /\\"\.?$/.test(t)) return false;
  return true;
}

export function sentenceSupportedByClaim(
  sentence: string,
  claimText: string,
  articleScore?: number,
): boolean {
  if (articleScore !== undefined && articleScore >= 38) return true;
  return claimTokenOverlap(claimText, sentence) >= 0.06;
}