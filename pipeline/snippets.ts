/**
 * Wikipedia snippet and UI copy: keep full sentences, not fragments after abbreviations.
 */

import {
  claimTokenOverlap,
  salienceTokensFromClaim,
  yearsInText,
} from "./article-match.js";

const TRAILING_ABBREVIATION =
  /\b(?:Mr|Mrs|Ms|Dr|St|Sr|Jr|Gov|Sen|Rep|Gen|Lt|Col|Prof|Mt|vs|etc|No|Vol|Fig|Dept|Inc|Ltd|Corp|Co|D\.C|U\.S|U\.K|H\.W|U\.S\.A|c|ca|approx|b|d|r)\.$/i;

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
  const parts = [...sentenceSegmenter.segment(text)].flatMap(({ segment }) =>
    segment
      .trim()
      .split(/(?<=[.!?])\s+(?=\d)/u)
      .map((part) => part.trim())
      .filter(Boolean),
  );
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
  if (/^[a-z]/.test(t)) return true;
  if (/={2,}/.test(t)) return true;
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

function tokenMatchesHint(token: string, hints: string[]): boolean {
  return hints.some(
    (hint) => hint === token || hint.startsWith(token) || token.startsWith(hint),
  );
}

/** Light variants so Italy/Italian and Impressionist/Impressionism still match. */
function tokenVariants(token: string): string[] {
  const t = token.toLowerCase();
  const out = new Set<string>([t]);
  if (t.endsWith("s") && t.length > 4 && !t.endsWith("ss")) out.add(t.slice(0, -1));
  else if (t.length > 2) out.add(`${t}s`);
  if (t.endsWith("y") && t.length > 3) out.add(`${t.slice(0, -1)}ian`);
  if (t.endsWith("ian") && t.length > 5) out.add(`${t.slice(0, -3)}y`);
  if (t.endsWith("ist") && t.length > 4) out.add(`${t.slice(0, -3)}ism`);
  if (t.endsWith("ism") && t.length > 4) out.add(`${t.slice(0, -3)}ist`);
  if (t === "tallest") out.add("highest");
  if (t === "highest") out.add("tallest");
  if (t.length > 4 && !t.endsWith("n")) out.add(`${t}n`);
  if (t.endsWith("n") && t.length > 5) out.add(t.slice(0, -1));
  return [...out];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function tokenWordMatch(variant: string, text: string): boolean {
  return new RegExp(
    `(?:^|[^\\p{L}\\p{N}])${escapeRegExp(variant)}(?:$|[^\\p{L}\\p{N}])`,
    "u",
  ).test(text.toLowerCase());
}

/** Word-boundary match, including light variants such as Italian / Impressionism. */
export function tokenInText(token: string, text: string): boolean {
  return tokenVariants(token).some((variant) => tokenWordMatch(variant, text));
}

function tokenExactInText(token: string, text: string): boolean {
  return tokenWordMatch(token.toLowerCase(), text);
}

function scoreSentenceForClaim(
  sentence: string,
  index: number,
  claimContext: string | undefined,
  hints: string[],
): number {
  const claim = claimContext ?? "";
  const claimYears = yearsInText(claim);
  const sentenceYears = yearsInText(sentence);
  let score = 0;
  if (claimYears.length > 0 && sentenceYears.length > 0) {
    score += claimYears.filter((y) => sentenceYears.includes(y)).length * 25;
  }
  const distinctive = salienceTokensFromClaim(claim).filter(
    (token) => token.length > 2 && !tokenMatchesHint(token, hints),
  );
  let distinctiveHits = 0;
  for (const token of distinctive) {
    if (tokenExactInText(token, sentence)) {
      distinctiveHits += 1;
      score += 36;
    } else if (tokenInText(token, sentence)) {
      distinctiveHits += 1;
      score += 22;
    }
  }
  if (distinctive.length > 0) score += (distinctiveHits / distinctive.length) * 50;
  if (distinctive.length > 0 && distinctiveHits === 0) score -= 36;
  for (const token of hints) {
    if (tokenInText(token, sentence)) score += 2;
  }
  // Lead bias: later sentences must add claim detail, not just repeat the subject name.
  score -= Math.min(index, 16) * 2.5;
  if (index === 0) score += 10;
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
    const distinctiveHit =
      !!claimContext &&
      salienceTokensFromClaim(claimContext).some(
        (token) =>
          token.length > 2 &&
          !tokenMatchesHint(token, hints) &&
          tokenInText(token, sentence),
      );
    const namedHit = hints.length === 0 || hints.some((token) => tokenInText(token, sentence));
    if (DANGLING_PRONOUN.test(sentence) && !namedHit && !distinctiveHit) return;
    if (hints.length > 0 && !namedHit && !distinctiveHit && overlap < 0.2 && index > 0) return;
    const score = scoreSentenceForClaim(sentence, index, claimContext, hints);
    if (score > bestScore) {
      bestScore = score;
      best = sentence;
    }
  });
  const firstMeaningful = sentences.find(
    (sentence) => !isSnippetFragment(sentence) && sentenceEndsComplete(sentence.trim()),
  )?.trim();
  if (best && firstMeaningful && claimContext) {
    const distinctive = salienceTokensFromClaim(claimContext).filter(
      (token) => token.length > 2 && !tokenMatchesHint(token, hints),
    );
    const detail = distinctive.length > 0 ? distinctive : salienceTokensFromClaim(claimContext);
    const bestHits = detail.filter((token) => tokenInText(token, best)).length;
    const firstHits = detail.filter((token) => tokenInText(token, firstMeaningful)).length;
    if (bestHits <= firstHits) return firstMeaningful;
  }
  if (best) return best;
  if (firstMeaningful) return firstMeaningful;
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
  if (/={2,}/.test(t)) return false;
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