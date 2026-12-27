/**
 * Browser copy of pipeline/snippets.ts (keep in sync).
 */

const TRAILING_ABBREVIATION =
  /\b(?:Mr|Mrs|Ms|Dr|St|Sr|Jr|Gov|Sen|Rep|Gen|Lt|Col|Prof|Mt|vs|etc|No|Vol|Fig|Dept|Inc|Ltd|Corp|Co|D\.C|U\.S|U\.K|H\.W|U\.S\.A)\.$/i;

const TRAILING_INITIAL = /\b[A-Z]\.$/;
const DANGLING_PRONOUN = /^(?:He|She|They|It|This|That|These|Those|His|Her|Their)\b/;

function joinAbbreviationParts(parts) {
  const out = [];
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

let sentenceSegmenter;

function splitSentences(text) {
  sentenceSegmenter ??= new Intl.Segmenter("en", { granularity: "sentence" });
  const parts = [...sentenceSegmenter.segment(text)].map(({ segment }) => segment.trim());
  return joinAbbreviationParts(parts);
}

const LIFE_DATES =
  /\b(?:c\.\s*)?\d{1,2}\s+[A-Za-z]+\s+\d{3,4}\s*[\u2013-]\s*\d{1,2}\s+[A-Za-z]+\s+\d{3,4}\b|\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{3,4}\s*[\u2013-]\s*(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{3,4}\b/;

const PRONUNCIATION_RESPELLING =
  /\b[A-Z]{2,}(?:-[A-Za-z\u00C0-\u024F\u0250-\u02AF]+)+\b|\b[\p{L}]*[əɪʊɔæɑɒɛθðʃʒŋ][\p{L}]*-[\p{L}]+\b|\b[\p{L}]+-[A-Z]{2,}\b/u;

export function stripPronunciationGuides(text) {
  return String(text ?? "")
    .replace(/\(([^()]*)\)/g, (full, inner) => {
      const pronunciation =
        /\[[^\[\]]+\]/.test(inner) ||
        PRONUNCIATION_RESPELLING.test(inner) ||
        (/\b(?:UK|US)\s*:/.test(inner) && /(?:French|pronounced|\[)/i.test(inner));
      if (!pronunciation) return full;
      const dates = inner.match(LIFE_DATES)?.[0];
      return dates ? `(${dates})` : "";
    })
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
}

function normalizeSnippetInput(content) {
  return stripPronunciationGuides(
    content
      .replace(/^(\.\.\.|…)+\s*/u, "")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

export function isSnippetFragment(sentence) {
  const t = sentence.trim();
  if (!t) return true;
  const body = t.replace(/[.!?]["')\]]?$/u, "").trim();
  if (!body) return true;
  if (/\b(?:[A-Z]\.){1,4}[A-Za-z]?$/u.test(body)) return true;
  if (/\b(?:U\.S|H\.W|U\.K|D\.C)\.?$/iu.test(body)) return true;
  const words = body.split(/\s+/).filter(Boolean);
  if (words.length === 1) {
    const word = words[0];
    if (word.length < 10 && /^[A-Z][a-z]*\.?$/u.test(word)) return true;
  }
  if (words.length <= 2 && body.length < 18) return true;
  const last = words.at(-1) ?? "";
  if (/^[A-Z]\.?$/u.test(last)) return true;
  if (body.length < 12 && !/[.!?]["')\]]?$/u.test(t)) return true;
  return false;
}

function sentenceEndsComplete(sentence) {
  return /[.!?]["')\]]?$/u.test(sentence.trim());
}

function hintTokens(hint) {
  if (!hint) return [];
  return hint
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length > 3);
}

export function pickBestCitationSentence(text, subjectHint) {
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
  const chosen = best || sentences.find((sentence) => !isSnippetFragment(sentence) && sentenceEndsComplete(sentence.trim()))?.trim() || sentences[0]?.trim() || normalized;
  if (!/^(?:He|She|It)\b/.test(chosen)) return chosen;
  const named = sentences
    .map((sentence) => sentence.trim())
    .find((sentence) => sentence && !/^(?:He|She|It)\b/.test(sentence) && !isSnippetFragment(sentence) && sentenceEndsComplete(sentence));
  return named || chosen;
}

export function firstCompleteSentence(text) {
  return pickBestCitationSentence(text);
}

export function cleanWikipediaSnippet(content, subjectHint) {
  const normalized = normalizeSnippetInput(content);
  if (!normalized) return "";
  const best = pickBestCitationSentence(normalized, subjectHint);
  return best || normalized;
}

export function isMeaningfulFactText(text, sourceTitle) {
  const t = String(text ?? "").trim();
  if (!t || isSnippetFragment(t)) return false;
  const title = String(sourceTitle ?? "").trim();
  if (title && t.toLowerCase() === title.toLowerCase()) return false;
  const words = t.replace(/[.!?]["')\]]?$/u, "").split(/\s+/).filter(Boolean);
  if (words.length < 4) return false;
  return true;
}