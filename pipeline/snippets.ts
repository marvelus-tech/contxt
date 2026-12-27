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

export function firstCompleteSentence(text: string): string {
  const normalized = normalizeSnippetInput(text);
  if (!normalized) return "";
  const sentences = splitSentences(normalized);
  for (const sentence of sentences) {
    if (!isSnippetFragment(sentence)) return sentence.trim();
  }
  return sentences[0]?.trim() ?? normalized;
}

/** Pick one or more sentences from Wikipedia search snippet text. */
export function cleanWikipediaSnippet(content: string): string {
  const normalized = normalizeSnippetInput(content);
  if (!normalized) return "";
  const sentences = splitSentences(normalized);
  let chosen = "";
  for (const sentence of sentences) {
    if (isSnippetFragment(sentence) && !chosen) continue;
    chosen = chosen ? `${chosen} ${sentence}` : sentence;
    if (!isSnippetFragment(chosen) && chosen.length >= 48) break;
    if (!isSnippetFragment(chosen) && /[.!?]["')\]]?$/u.test(chosen.trim())) break;
  }
  if (chosen && !isSnippetFragment(chosen)) return chosen.trim();
  const fallback = firstCompleteSentence(normalized);
  return fallback;
}