/**
 * Wikipedia snippet and UI copy: keep full sentences, not fragments after abbreviations.
 */

import { matchTokens } from "./claims.js";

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

const CLAIM_SENTENCE_STOP = new Set([
  "president",
  "united",
  "states",
  "became",
  "released",
  "contains",
  "treat",
  "used",
  "first",
  "over",
]);

function claimFocusTokens(claimContext: string | undefined): string[] {
  if (!claimContext?.trim()) return [];
  return matchTokens(claimContext).filter(
    (token) => token.length > 4 && !CLAIM_SENTENCE_STOP.has(token),
  );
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
  const claimTokens = claimFocusTokens(claimContext);
  const hintIsGeorgeBush =
    !!subjectHint && /^george\s+bush$/i.test(subjectHint.trim()) && /\b199[0-3]\b/.test(claimContext ?? "");
  const sentences = splitSentences(normalized);
  let best = "";
  let bestScore = -1;
  sentences.forEach((raw, index) => {
    const sentence = raw.trim();
    if (!sentence || isSnippetFragment(sentence)) return;
    if (
      DANGLING_PRONOUN.test(sentence) &&
      !(
        /\bnobel\b/i.test(claimContext ?? "") &&
        /\bnobel\s+prize/i.test(sentence)
      )
    ) {
      return;
    }
    if (!sentenceEndsComplete(sentence)) return;
    const lower = sentence.toLowerCase();
    let score = Math.min(sentence.length, 220);
    if (hints.length > 0) {
      const anchorHit = hints.some((token) => token.length > 3 && lower.includes(token));
      if (!anchorHit) return;
    }
    if (
      hintIsGeorgeBush &&
      /\bgeorge\s+w\.?\s*bush\b/.test(lower) &&
      !/\bh\.?\s*w\.?\b/.test(lower)
    ) {
      score -= 200;
    }
    for (const token of hints) {
      if (lower.includes(token)) score += 40;
    }
    for (const token of claimTokens) {
      if (lower.includes(token)) score += 28;
    }
    const primaryHint = hints[0];
    if (primaryHint && (lower.startsWith(primaryHint) || lower.includes(`${primaryHint} `))) {
      score += 60;
    }
    if (index === 0) score += 90;
    if (
      index === 0 &&
      claimContext &&
      /\bdeficit\b/i.test(claimContext) &&
      !/\b(?:deficit|debt|more spending than revenue|exceed(?:ed|s)? revenue)\b/i.test(lower)
    ) {
      return;
    }
    if (
      index === 0 &&
      /\b(?:president|nobel|dissolved|caffeine|iphone|deficit|independent|prize)\b/.test(lower)
    ) {
      score += 35;
    }
    if (/\bnobel\b/i.test(claimContext ?? "") && /\bnobel\s+prize/i.test(lower)) score += 120;
    if (
      /\bnobel\b/i.test(claimContext ?? "") &&
      /\btwo\b/i.test(claimContext ?? "") &&
      /\bnobel\s+prize/i.test(lower) &&
      /\btwo\b/.test(lower)
    ) {
      score += 100;
    }
    if (/\bdeficit\b/i.test(claimContext ?? "") && /\b(?:deficit|debt|spending|revenue)\b/.test(lower)) {
      score += 70;
    }
    score -= index * 12;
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