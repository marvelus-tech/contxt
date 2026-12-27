// pipeline/numbers.ts
var UNITS = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19
};
var TENS = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90
};
var SCALES = {
  thousand: 1e3,
  million: 1e6,
  billion: 1e9,
  trillion: 1e12
};
var ORDINALS = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
  twentieth: 20,
  fiftieth: 50,
  hundredth: 100
};
function isNumberWord(word) {
  return word in UNITS || word in TENS || word in SCALES || word === "hundred";
}
function ordinalSuffix(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return "th";
  return { 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th";
}
function parseWords(words) {
  let total = 0;
  let current = 0;
  let seen = false;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (word in UNITS) current += UNITS[word];
    else if (word in TENS) current += TENS[word];
    else if (word === "hundred") current = (current || 1) * 100;
    else if (word in SCALES) {
      total += (current || 1) * SCALES[word];
      current = 0;
    } else if (word === "and" || word === "a") continue;
    else if (word === "half") current += 0.5;
    else return void 0;
    seen = true;
  }
  return seen ? total + current : void 0;
}
function formatNumber(value) {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
}
function digitizeNumbers(text) {
  let out = text.replace(
    /\$?(\d+(?:\.\d+)?)\s+(thousand|million|billion|trillion)\b/gi,
    (match, value, scale) => `${match.startsWith("$") ? "$" : ""}${formatNumber(Number(value) * SCALES[scale.toLowerCase()])}`
  ).replace(/\$(\d[\d,]*(?:\.\d+)?)/g, (_m, value) => `${value.replace(/,/g, "")} dollars`).replace(/\b(\d{1,3}(?:,\d{3})+)\b/g, (m) => m.replace(/,/g, "")).replace(/(\d)\s*%/g, "$1 percent");
  out = out.replace(
    /\b(?:(nineteen|twenty)[\s-]+)?(twenties|thirties|forties|fifties|sixties|seventies|eighties|nineties)\b/gi,
    (_match, century, decade) => {
      const tens = TENS[decade.toLowerCase().replace(/ies$/, "y")];
      const prefix = century ? century.toLowerCase() === "nineteen" ? "19" : "20" : "";
      return `${prefix}${tens}s`;
    }
  );
  out = out.replace(
    /\b(nineteen|twenty)[\s-]+(ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-]+(one|two|three|four|five|six|seven|eight|nine))?\b/gi,
    (match, century, tens, unit) => {
      const lower = tens.toLowerCase();
      const prefix = century.toLowerCase() === "nineteen" ? 1900 : 2e3;
      const rest = (UNITS[lower] ?? TENS[lower] ?? 0) + (unit ? UNITS[unit.toLowerCase()] : 0);
      if (prefix === 2e3 && !(lower in TENS)) return match;
      return String(prefix + rest);
    }
  );
  const tokens = out.split(/(\s+|(?<=\w)-(?=\w))/);
  const result = [];
  let run = [];
  let runRaw = [];
  const flush = () => {
    if (run.length === 0) return;
    const tail = [];
    while (run.length && ["and", "a", "half"].includes(run.at(-1)) && !(run.at(-1) === "half" && run.at(-2) === "a")) {
      run.pop();
      tail.unshift(runRaw.pop());
    }
    const value = run.length ? parseWords(run) : void 0;
    if (value !== void 0 && (run[0] === "hundred" || run[0] in SCALES)) {
      const last = result.length - 1;
      const article = result[last - 1];
      if (/^\s+$/.test(result[last] ?? "") && article?.toLowerCase() === "a") {
        result.splice(last - 1, 2);
      }
    }
    if (value !== void 0) result.push(formatNumber(value));
    else result.push(runRaw.join(" "));
    if (tail.length) result.push(` ${tail.join(" ")}`);
    run = [];
    runRaw = [];
  };
  for (const token of tokens) {
    if (/^\s+$/.test(token) || token === "-") {
      if (run.length) continue;
      result.push(token);
      continue;
    }
    const match = token.match(/^([A-Za-z]+)([^A-Za-z]*)$/);
    const word = match?.[1]?.toLowerCase();
    if (word && (isNumberWord(word) || run.length > 0 && ["and", "a", "half"].includes(word))) {
      run.push(word);
      runRaw.push(match[1]);
      if (match[2]) {
        flush();
        result.push(match[2]);
      }
      continue;
    }
    if (run.length) {
      flush();
      result.push(" ");
    }
    const ordinal = word ? ORDINALS[word] : void 0;
    if (ordinal !== void 0 && word !== "second") {
      result.push(`${ordinal}${ordinalSuffix(ordinal)}${match[2] ?? ""}`);
    } else result.push(token);
  }
  flush();
  return result.join("").replace(/[ \t]{2,}/g, " ").replace(/ ([,.;:!?])/g, "$1").trim();
}
function extractFigures(text) {
  return [...digitizeNumbers(text).matchAll(/\b\d+(?:\.\d+)?(?:st|nd|rd|th|s)?\b/g)].map((m) => m[0]);
}
function hasNumber(text) {
  const cleaned = text.replace(/\b(one|first)\b(?![\s-]+(hundred|thousand|million|billion|trillion|percent))/gi, "").replace(/\b(1st|one)\b/gi, "");
  return extractFigures(cleaned).some((figure) => figure !== "1") || /\b(?:twice|double|triple|tripled|doubled|halved|percent)\b/i.test(text);
}
function hasStatistic(text) {
  const digits = digitizeNumbers(text);
  if (/\b(?:twice|double|triple|tripled|doubled|halved|percent)\b/i.test(text)) return true;
  for (const match of digits.matchAll(/\b(\d+(?:\.\d+)?)(st|nd|rd|th|s)?\b(\s+\w+)?/g)) {
    const value = Number(match[1]);
    const suffix = match[2];
    const unit = (match[3] ?? "").trim().toLowerCase();
    if (suffix && value !== 1) return true;
    if (value >= 10) return true;
    if (/^(?:percent|dollars?|years?|months?|weeks?|days?|million|billion|trillion|times|points?|jobs|people|states)$/.test(unit) && value !== 1) {
      return true;
    }
  }
  return false;
}

// pipeline/claims.ts
var SUBJECTIVE_SIZE = /\b(?:tiny|tiniest|small|smallest|big|biggest|huge|largest|massive|enormous|giant|miniature)\b/i;
var CHECKABLE_TYPES = /* @__PURE__ */ new Set(["statistic", "factual"]);
var GREETING = /^(?:(?:well|and|so),?\s+)?(?:good (?:evening|morning|afternoon|night)|thank you|thanks|welcome|hello|hi)\b|\bladies and gentlemen\b/i;
var PROCEDURAL = [
  /\b\d+[\s-]minutes?\b.*\b(?:response|rebuttal|answer|statement|each)\b/i,
  /\b(?:response|rebuttal)\b.*\b\d+[\s-]minutes?\b/i,
  /\b(?:a|one|1)[\s-]minute(?: response)?,? sir\b/i,
  /\bquestion (?:goes|is) to\b/i,
  /\b(?:first|next|last) (?:topic|question)\b/i,
  /\bwe (?:move|turn|go) (?:now )?to\b/i,
  /\bit will be asked by\b/i,
  /\bwill be asking (?:the )?questions\b/i,
  /\b(?:closing statements?|opening statements?|rebuttals?)\b/i,
  /\b(?:commission on presidential debates|the moderator|format agreed|determined by a drawing|order of those)\b/i,
  /\byour time is up\b|\btime'?s up\b/i,
  /\bwill have up to\b|\bwill have \d+ minutes?\b/i,
  /\byou have (?:\d+|one|two|a) (?:minutes?|seconds?)\b/i,
  /\b(?:\d+|one|two|a) minutes? to (?:respond|answer|reply)\b/i,
  /\bsubject matter of the questions\b/i
];
var FILLER_START = /^(?:well|now|look|okay|ok|yes|no|sure|right|all right|let me|let me say|you know|i'm sorry|that's (?:right|fine|true)|i see|go ahead)\b[,.!]?/i;
var FILLER_ANYWHERE = /\b(?:i'll talk about that|let me (?:just )?(?:say|finish|correct)|i have to correct one thing|i want to say this|that's what i want to do|we'll (?:just )?(?:have to )?see|we'll talk about|i'd say|i would say)\b|\((?:laughter|applause|crosstalk)\)/i;
var PROMISE = /\b(?:i|we)\s+(?:will|'ll|shall|am going to|'m going to|are going to|'re going to|want to|wanna|intend to|plan to|pledge|promise|would like to|'d like to|would|'d)\b|\b(?:i|we)'(?:ll|d)\b|\bmy (?:plan|program|proposal|budget|administration) (?:will|would)\b/i;
var PREDICTION = /\b(?:will|won't|is going to|are going to|going to be|would|wouldn't|next year|in the next \d+ years|by (?:19|20)\d\d)\b/i;
var OPINION = /\b(?:i think|i believe|i feel|i don't believe|i don't think|in my (?:view|opinion)|should|shouldn't|must|ought|need to|have to|has to|it's time|i (?:don't|cannot|can't) accept|wrong|best|worst|mind-boggling|insanity|important|enough|courage|hope|deserve)\b/i;
var FACTUAL = /\b(?:was|were|had|did|has been|have been|went|came|passed|voted|signed|created|lost|gained|cut|raised|increased|decreased|rose|fell|approved|announced|planned|ranks?|ranked|put|elected|served|spent|owe|owes|is|are|has|have|been|saw|said|told|gave|made|won|built|lowered|doubled)\b|\b\w{3,}ed\b/i;
function wordCount(text) {
  return (text.match(/\b[\p{L}\p{N}']+\b/gu) ?? []).length;
}
function classifyClaim(text, context = {}) {
  const trimmed = text.trim();
  const words = wordCount(trimmed);
  const numeric = hasNumber(trimmed);
  const hedged = /\b(?:i'd say|i would say|i'd hate|i would hate)\b/i.test(trimmed);
  if (GREETING.test(trimmed) && words <= 10) return { keep: false, reason: "greeting", checkable: false };
  const digits = digitizeNumbers(trimmed);
  if (PROCEDURAL.some((pattern) => pattern.test(trimmed) || pattern.test(digits))) {
    return { keep: false, reason: "procedural", checkable: false };
  }
  if (/\?["')\]]?$/.test(trimmed)) return { keep: false, reason: "question", checkable: false };
  const curiosityWonder = /\b(?:i|we)\s+wonder(?:ing)?\b/i.test(trimmed) || /\bwonder(?:ing)?\s+(?:where|if|whether|how|why|when)\b/i.test(trimmed);
  if (curiosityWonder) return { keep: true, type: "opinion", checkable: false, curiosity: true };
  if (context.moderator && !hasStatistic(trimmed)) {
    return { keep: false, reason: "procedural", checkable: false };
  }
  if (words < 5 || FILLER_START.test(trimmed) && words < 9 && !numeric || FILLER_ANYWHERE.test(trimmed) && words < 14) {
    return { keep: false, reason: "filler", checkable: false };
  }
  let type;
  if (PROMISE.test(trimmed) && !hedged) type = "promise";
  else if (hasStatistic(trimmed)) type = "statistic";
  else if (PREDICTION.test(trimmed)) type = "prediction";
  else if (OPINION.test(trimmed)) type = "opinion";
  else if (FACTUAL.test(trimmed) || /\s[A-Z][a-z]+/.test(trimmed.slice(1))) type = "factual";
  else type = "opinion";
  const checkable = CHECKABLE_TYPES.has(type) && !(SUBJECTIVE_SIZE.test(trimmed) && !hasStatistic(trimmed) && type === "factual");
  if (SUBJECTIVE_SIZE.test(trimmed) && !hasStatistic(trimmed) && type === "factual") {
    type = "opinion";
  }
  return { keep: true, type, checkable };
}
function stripQuestionTail(text) {
  return text.replace(/\?+["')\]]?\s*$/u, "").trim();
}
function rewriteQuestionToClaim(text, priorEntityPhrase) {
  const trimmed = text.trim();
  if (!/\?/u.test(trimmed)) return null;
  const body = stripQuestionTail(trimmed);
  if (!body) return { unresolved: true };
  const lower = body.toLowerCase();
  let declarative = "";
  const foundIn = body.match(/^are\s+(.+?)\s+found\s+in\s+(.+?)$/iu);
  if (foundIn) {
    declarative = `${foundIn[1]} are found in ${stripQuestionTail(foundIn[2])}.`;
  }
  const areIn = !declarative && body.match(/^are\s+(.+?)\s+in\s+(?:the\s+)?(.+?)$/iu);
  if (areIn) declarative = `${areIn[1]} are in ${stripQuestionTail(areIn[2])}.`;
  const areThey = !declarative && body.match(/^are\s+they\s+(.+?)$/iu);
  if (areThey) {
    if (!priorEntityPhrase) return { unresolved: true };
    declarative = `${priorEntityPhrase} are ${areThey[1]}.`;
  }
  const doDoes = !declarative && body.match(/^(?:do|does)\s+(.+?)\s+(.+?)$/iu);
  if (doDoes) {
    const subj = doDoes[1];
    const rest = doDoes[2];
    declarative = /\b(?:he|she|it)\b/i.test(subj) ? `${subj} ${rest.replace(/\?$/, "")}.` : `${subj} ${rest}.`;
  }
  const canCould = !declarative && body.match(/^(?:can|could)\s+(.+?)\s+(.+?)$/iu);
  if (canCould) declarative = `${canCould[1]} can ${canCould[2]}.`;
  const thereBe = /^((?:is|are)\s+there\b)/i.test(body);
  const copula = !declarative && !thereBe && body.match(/^(is|are|was|were)\s+(.+?)\s+(.+?)$/iu);
  if (copula) {
    const [, aux, subj, pred] = copula;
    const verb = aux.toLowerCase() === "is" ? "is" : aux.toLowerCase() === "are" ? "are" : aux.toLowerCase() === "was" ? "was" : "were";
    declarative = `${subj} ${verb} ${pred}.`;
  }
  if (!declarative) {
    declarative = `${body.replace(/^(?:who|what|when|where|why|how)\s+/iu, "").trim()}.`;
    if (declarative === ".") return { unresolved: true };
  }
  return { text: declarative.replace(/\s+/g, " ").replace(/\.\.+$/, "."), derivedFromQuestion: true };
}
var STOP = new Set(
  "a an and are as at be but by for from has have i in is it its of on or so that the their there they this to was we were with you your our my me he she his her him them us not do does did".split(" ")
);
function matchTokens(text) {
  return [
    ...new Set(
      digitizeNumbers(text).toLowerCase().replace(/\bdollars?\b/g, "").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((token) => token.length > 1 && !STOP.has(token)).map((token) => {
        if (token.length <= 4) return token;
        if (token.endsWith("s") && !token.endsWith("ss")) {
          const sans = token.slice(0, -1);
          if (sans.length >= 4) return sans;
        }
        return token;
      })
    )
  ];
}
function claimSimilarity(a, b) {
  const setB = new Set(b.tokens);
  const shared = a.tokens.filter((token) => setB.has(token)).length;
  const union = (/* @__PURE__ */ new Set([...a.tokens, ...b.tokens])).size;
  const jaccard = union ? shared / union : 0;
  const sharedFigure = a.figures.some((figure) => b.figures.includes(figure));
  return sharedFigure && shared >= 3 && jaccard >= 0.3 ? Math.max(jaccard, 0.5 + jaccard / 2) : jaccard;
}
var ClaimIndex = class {
  constructor(threshold = 0.55) {
    this.threshold = threshold;
  }
  threshold;
  merged = [];
  add(occurrence) {
    const tokens = matchTokens(occurrence.text);
    const figures = extractFigures(occurrence.text).filter((figure) => figure !== "1");
    let best;
    for (const claim2 of this.merged) {
      const score = claimSimilarity({ tokens, figures }, claim2);
      if (!best || score > best.score) best = { claim: claim2, score };
    }
    if (best && best.score >= this.threshold) {
      best.claim.occurrences.push(occurrence);
      return { merged: best.claim, isRepeat: true };
    }
    const claim = { id: occurrence.claimId, tokens, figures, occurrences: [occurrence] };
    this.merged.push(claim);
    return { merged: claim, isRepeat: false };
  }
};

// pipeline/entities.ts
var COMMA_PLACE = /\b[A-Z][\p{L}\p{N}'-]*(?:\s+[A-Z][\p{L}\p{N}'-]*)*,\s*(?:Ontario|California|Texas|Florida|New York|Alaska|Hawaii|Quebec|British Columbia)\b/gu;
function normalizePhrase(phrase) {
  return phrase.replace(/\s+/g, " ").trim();
}
var CAP_TOKEN = "[A-Z][\\p{L}\\p{N}'-]*";
function extractEntityPhrases(text) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  const add = (raw) => {
    const phrase = normalizePhrase(raw);
    const key = phrase.toLowerCase();
    if (phrase.length < 2 || seen.has(key)) return;
    seen.add(key);
    out.push(phrase);
  };
  for (const match of text.matchAll(
    /\bLake\s+(?:[A-Z][\p{L}\p{N}'-]*(?:\s+[A-Z][\p{L}\p{N}'-]*)*)/gu
  )) {
    add(match[0]);
  }
  for (const match of text.matchAll(COMMA_PLACE)) {
    add(match[0]);
  }
  for (const match of text.matchAll(new RegExp(`\\b${CAP_TOKEN}(?:\\s+${CAP_TOKEN})+`, "gu"))) {
    add(match[0]);
  }
  for (const match of text.matchAll(new RegExp(`\\b${CAP_TOKEN}`, "gu"))) {
    const word = match[0];
    if (/^(?:I|We|The|A|An|And|Or|But|In|On|At|To|For|Of|Is|Are|Was|Were|It|They|He|She|You|Your|Our|My|Mr|Mrs|Ms|Dr|St|US|U\.S\.)$/i.test(word)) {
      continue;
    }
    add(word);
  }
  out.sort((a, b) => b.length - a.length || a.localeCompare(b));
  return out;
}
var WRITTEN_NUMBER_WORDS = /* @__PURE__ */ new Set([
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
  "thousand"
]);
var LOWER_SUBJECT_LOW_QUALITY = /* @__PURE__ */ new Set([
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
  "is"
]);
function extractLowercaseSubjectPhrases(text) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  const tailRx = /^(?:\d+\s+)?(?:dollars|years|percent|people|students|citizens|voters|points)\b|\b(?:billion|million|trillion|thousand)\s+dollars\b/i;
  const pushTitled = (words) => {
    if (words.length < 2) return;
    if (words.some((w) => ENTITY_PHRASE_STOP.has(w))) return;
    if (words.some((w) => WRITTEN_NUMBER_WORDS.has(w))) return;
    if (words.every((w) => LOWER_SUBJECT_LOW_QUALITY.has(w))) return;
    if (words.filter((w) => !LOWER_SUBJECT_LOW_QUALITY.has(w)).length < 2) return;
    const titled = words.map((w) => w.length > 0 ? `${w[0].toUpperCase()}${w.slice(1)}` : w).join(" ");
    const key = titled.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(titled);
  };
  for (const match of text.matchAll(/\b([a-z][\p{L}']{2,}(?:\s+[a-z][\p{L}']{2,}){1,2})\b/gu)) {
    const raw = match[1].trim();
    if (tailRx.test(raw)) continue;
    let words = raw.split(/\s+/).filter(Boolean);
    if (words.length < 2) continue;
    if (words.length >= 3 && LOWER_SUBJECT_LOW_QUALITY.has(words.at(-1))) {
      pushTitled(words.slice(0, -1));
      words = words.slice(0, -1);
    }
    if (words.length >= 3 && LOWER_SUBJECT_LOW_QUALITY.has(words.at(-1))) continue;
    pushTitled(words);
  }
  out.sort((a, b) => b.length - a.length || a.localeCompare(b));
  return out;
}
var ENTITY_PHRASE_STOP = /* @__PURE__ */ new Set([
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
  "her"
]);
function isPlausibleSubjectPhrase(phrase) {
  const stripped = phrase.replace(/^The\s+/i, "").trim();
  const words = stripped.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  const stopCount = words.filter((w) => ENTITY_PHRASE_STOP.has(w)).length;
  if (stopCount === words.length) return false;
  if (words.length < 2 && stopCount > 0) return false;
  if (words.length >= 2 && stopCount / words.length > 0.5) return false;
  return true;
}
function claimSubjectPhrases(claimText) {
  const base = claimText.replace(/^\s*(?:i|we)\s+wonder(?:ing)?\s*/i, "").replace(/\?["')\]]?\s*$/i, "").trim();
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
function entityPhrasesToTokens(phrases) {
  const tokens = /* @__PURE__ */ new Set();
  for (const phrase of phrases) {
    for (const part of phrase.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
      if (part.length > 1) tokens.add(part);
    }
  }
  return [...tokens];
}

// pipeline/discourse.ts
var QUERY_STOP = /* @__PURE__ */ new Set([
  "wonder",
  "wondering",
  "interesting",
  "species",
  "really",
  "very",
  "just",
  "maybe",
  "like",
  "think",
  "know",
  "said",
  "located",
  "location",
  "where",
  "they",
  "them",
  "their",
  "there",
  "tiny",
  "tiniest",
  "small",
  "widow",
  "black"
]);
var WEAK_ALONE = /* @__PURE__ */ new Set(["tiny", "widow", "black"]);
var MAX_AGE_MS = 12e4;
var MAX_ENTRIES = 12;
var RECENT_BOOST_MS = 2e4;
function anchorAllowed(token, entityTokens) {
  if (WEAK_ALONE.has(token) && !entityTokens.has(token)) return false;
  return true;
}
var SessionDiscourseBuffer = class {
  entries = [];
  push(text, mediaMs) {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.entries.push({ text: trimmed, mediaMs });
    this.prune(mediaMs);
  }
  prune(mediaMs) {
    this.entries = this.entries.filter((entry) => mediaMs - entry.mediaMs <= MAX_AGE_MS);
    if (this.entries.length > MAX_ENTRIES) {
      this.entries = this.entries.slice(-MAX_ENTRIES);
    }
  }
  snapshot(mediaMs) {
    this.prune(mediaMs);
    const recentText = this.entries.map((entry) => entry.text).join(" ");
    const entityPhrases = extractEntityPhrases(recentText);
    const dominantEntities = entityPhrasesToTokens(entityPhrases).filter((w) => !QUERY_STOP.has(w));
    const entityTokenSet = new Set(dominantEntities);
    const tokenWeights = /* @__PURE__ */ new Map();
    for (const entry of this.entries) {
      const boost = mediaMs - entry.mediaMs <= RECENT_BOOST_MS ? 2 : 1;
      for (const token of matchTokens(entry.text)) {
        if (QUERY_STOP.has(token) || !anchorAllowed(token, entityTokenSet)) continue;
        if (!entityTokenSet.has(token)) continue;
        tokenWeights.set(token, (tokenWeights.get(token) ?? 0) + boost);
      }
      for (const entity of dominantEntities) {
        tokenWeights.set(entity, (tokenWeights.get(entity) ?? 0) + boost);
      }
    }
    const priorText = this.entries.slice(0, -1).map((entry) => entry.text).join(" ");
    const priorEntities = entityPhrasesToTokens(extractEntityPhrases(priorText));
    const latestEntities = entityPhrasesToTokens(
      extractEntityPhrases(this.entries.at(-1)?.text ?? "")
    );
    const topicBoundary = priorEntities.length > 0 && latestEntities.length > 0 && !latestEntities.some((token) => priorEntities.includes(token));
    let primaryAnchor = "";
    if (!topicBoundary) {
      let best = 0;
      for (const entity of dominantEntities) {
        const weight = tokenWeights.get(entity) ?? 0;
        if (weight > best) {
          best = weight;
          primaryAnchor = entity;
        }
      }
    }
    const anchors = [
      .../* @__PURE__ */ new Set([
        ...matchTokens(recentText).filter((t) => !QUERY_STOP.has(t) && entityTokenSet.has(t)),
        ...dominantEntities
      ])
    ];
    if (primaryAnchor && !anchors.includes(primaryAnchor)) anchors.unshift(primaryAnchor);
    return { anchors, recentText, dominantEntities, primaryAnchor };
  }
};

// pipeline/article-match.ts
var SALIENCE_STOP = /* @__PURE__ */ new Set([
  "wonder",
  "wondering",
  "interesting",
  "really",
  "very",
  "just",
  "maybe",
  "like",
  "think",
  "know",
  "said",
  "located",
  "location",
  "where",
  "they",
  "them",
  "their",
  "there",
  "states",
  "united",
  "president",
  "became",
  "contains",
  "treat",
  "used",
  "first",
  "over",
  "about",
  "also",
  "into",
  "from",
  "with",
  "that",
  "this",
  "were",
  "was",
  "are",
  "the",
  "and",
  "for"
]);
function normalizeMatchHaystack(value) {
  return value.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}
function yearsInText(text) {
  return [...new Set(digitizeNumbers(text).match(/\b(?:19|20)\d{2}\b/g) ?? [])];
}
function salienceTokensFromClaim(claimText) {
  const digitized = digitizeNumbers(claimText);
  const tokens = matchTokens(digitized).filter(
    (t) => t.length > 2 && !SALIENCE_STOP.has(t) && !/^\d{7,}$/.test(t)
  );
  for (const scale of ["trillion", "billion", "million", "thousand"]) {
    if (digitized.toLowerCase().includes(scale) && !tokens.includes(scale)) {
      tokens.push(scale);
    }
  }
  return [...new Set(tokens)];
}
function phraseInHaystack(phrase, haystack) {
  const norm = normalizeMatchHaystack(haystack);
  const parts = phrase.toLowerCase().replace(/^the\s+/, "").split(/[^\p{L}\p{N}]+/u).filter((p) => p.length > 1);
  if (parts.length === 0) return false;
  return parts.every((part) => norm.includes(part));
}
function tokenStem(token) {
  const t = token.toLowerCase();
  if (t.length > 4 && t.endsWith("s")) return t.slice(0, -1);
  return t;
}
function titleMatchesEntityPhrase(title, entityPhrase) {
  if (phraseInHaystack(entityPhrase, title)) return true;
  const parts = entityPhrase.toLowerCase().replace(/^the\s+/, "").split(/[^\p{L}\p{N}]+/u).filter((p) => p.length > 2);
  const hay = normalizeMatchHaystack(title);
  if (parts.length === 1) {
    const stem = tokenStem(parts[0]);
    return hay.includes(parts[0]) || stem.length > 3 && hay.includes(stem);
  }
  return false;
}
function claimTokenOverlap(claimText, haystack) {
  const tokens = salienceTokensFromClaim(claimText);
  if (tokens.length === 0) return 0;
  const norm = normalizeMatchHaystack(haystack);
  const hits = tokens.filter((t) => norm.includes(t));
  return hits.length / tokens.length;
}
function titleExtraTokens(entityPhrase, title, claimText) {
  const claimNorm = new Set(salienceTokensFromClaim(claimText));
  const entityParts = new Set(
    entityPhrase.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((p) => p.length > 1)
  );
  const titleParts = (title.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter(
    (p) => !entityParts.has(p) && !claimNorm.has(p)
  );
  return titleParts;
}
var NARROW_TOPIC_WORDS = /\b(?:campaign|election|dissolution|incident|presidency|ministry|cabinet|government|scandal|affair|meme|hoax|gaffe|controversy|attempt|assassination|list|vomiting|protocol|treaty|accord|agreement)\b/i;
function narrowArticlePenalty(entityPhrase, title, claimText) {
  let penalty = 0;
  const extra = titleExtraTokens(entityPhrase, title, claimText);
  for (const token of extra) {
    if (NARROW_TOPIC_WORDS.test(token)) penalty += 12;
  }
  const entityNorm = normalizeMatchHaystack(entityPhrase);
  const titleNorm = normalizeMatchHaystack(title);
  if (titleNorm.length > entityNorm.length + 12 && !titleNorm.startsWith(entityNorm)) {
    penalty += Math.min(15, (titleNorm.length - entityNorm.length) / 8);
  }
  if (/^presidency of\b/i.test(title.trim()) && !/\bpresidency of\b/i.test(claimText.toLowerCase())) {
    penalty += /\bpresiden/.test(claimText.toLowerCase()) ? 5 : 14;
  }
  if (/^list of\b/i.test(title.trim()) && !/\blist of\b/i.test(claimText.toLowerCase())) {
    penalty += 40;
  }
  return penalty;
}
function nameVariantYearConflict(entityPhrase, articleTitle, introText, claimText) {
  const entityParts = entityPhrase.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const titleParts = articleTitle.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (entityParts.length < 2 || titleParts.length <= entityParts.length) return false;
  const entitySet = new Set(entityParts);
  const extraInTitle = titleParts.filter((p) => !entitySet.has(p) && p.length > 1);
  if (extraInTitle.length === 0) return false;
  const claimYears = yearsInText(claimText);
  if (claimYears.length === 0) return false;
  const articleYears = yearsInText(`${articleTitle} ${introText}`);
  if (articleYears.length === 0) return false;
  const claimYearSet = new Set(claimYears);
  const overlaps = articleYears.some((y) => claimYearSet.has(y));
  if (overlaps) return false;
  const articleMin = Math.min(...articleYears.map(Number));
  const articleMax = Math.max(...articleYears.map(Number));
  const claimInRange = claimYears.some((y) => {
    const n = Number(y);
    return n >= articleMin - 1 && n <= articleMax + 1;
  });
  return !claimInRange;
}
function scoreArticleForClaim(title, bodyText, claimText, entityPhrase) {
  const hay = `${title} ${bodyText}`;
  let score = claimTokenOverlap(claimText, hay) * 100;
  const claimYears = yearsInText(claimText);
  const hayYears = yearsInText(hay);
  if (claimYears.length > 0 && hayYears.length > 0) {
    const shared = claimYears.filter((y) => hayYears.includes(y)).length;
    score += shared * 18;
    if (shared === 0) score -= 22;
  }
  if (titleMatchesEntityPhrase(title, entityPhrase)) score += 28;
  else if (phraseInHaystack(entityPhrase, hay)) score += 12;
  score -= narrowArticlePenalty(entityPhrase, title, claimText);
  if (nameVariantYearConflict(entityPhrase, title, bodyText, claimText)) score -= 80;
  if (/\bmay refer to:\b/i.test(bodyText)) score -= 60;
  return score;
}
function episodeTitleWithoutClaimContext(title, claimText) {
  const episodeRx = /\b(?:incident|scandal|affair|meme|hoax|gaffe|controversy|attempt|assassination|vomiting)\b/i;
  if (!episodeRx.test(title)) return false;
  const normClaim = normalizeMatchHaystack(claimText);
  const words = title.toLowerCase().match(/[\p{L}]{4,}/gu) ?? [];
  return words.some((w) => episodeRx.test(w) && !normClaim.includes(w));
}
var MIN_ARTICLE_MATCH_SCORE = 18;

// pipeline/snippets.ts
var TRAILING_ABBREVIATION = /\b(?:Mr|Mrs|Ms|Dr|St|Sr|Jr|Gov|Sen|Rep|Gen|Lt|Col|Prof|Mt|vs|etc|No|Vol|Fig|Dept|Inc|Ltd|Corp|Co|D\.C|U\.S|U\.K|H\.W|U\.S\.A)\.$/i;
var TRAILING_INITIAL = /\b[A-Z]\.$/;
function joinAbbreviationParts(parts) {
  const out = [];
  for (const part of parts.filter(Boolean)) {
    const last = out.at(-1);
    if (last !== void 0 && (TRAILING_ABBREVIATION.test(last.trim()) || TRAILING_INITIAL.test(last.trim()))) {
      out[out.length - 1] = `${last} ${part}`;
    } else {
      out.push(part);
    }
  }
  return out;
}
var sentenceSegmenter;
function splitSentences(text) {
  sentenceSegmenter ??= new Intl.Segmenter("en", { granularity: "sentence" });
  const parts = [...sentenceSegmenter.segment(text)].map(({ segment }) => segment.trim());
  return joinAbbreviationParts(parts);
}
function normalizeSnippetInput(content) {
  return content.replace(/^(\.\.\.|…)+\s*/u, "").replace(/\s+/g, " ").trim();
}
function isSnippetFragment(sentence) {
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
var DANGLING_PRONOUN = /^(?:He|She|They|It|This|That|These|Those|His|Her|Their)\b/;
function sentenceEndsComplete(sentence) {
  return /[.!?]["')\]]?$/u.test(sentence.trim());
}
function hintTokens(hint) {
  if (!hint) return [];
  return hint.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((t) => t.length > 2);
}
function scoreSentenceForClaim(sentence, index, claimContext, hints) {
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
function pickBestCitationSentence(text, subjectHint, claimContext) {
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
function cleanWikipediaSnippet(content, subjectHint) {
  const normalized = normalizeSnippetInput(content);
  if (!normalized) return "";
  const best = pickBestCitationSentence(normalized, subjectHint);
  if (best) return best;
  return normalized;
}
function isMeaningfulFactText(text, sourceTitle) {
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
function sentenceSupportedByClaim(sentence, claimText, articleScore) {
  if (articleScore !== void 0 && articleScore >= 38) return true;
  return claimTokenOverlap(claimText, sentence) >= 0.06;
}

// pipeline/relevance.ts
var QUERY_STOP2 = /* @__PURE__ */ new Set([
  "wonder",
  "wondering",
  "interesting",
  "species",
  "really",
  "very",
  "just",
  "maybe",
  "like",
  "think",
  "know",
  "said",
  "located",
  "location",
  "where",
  "they",
  "them",
  "their",
  "there",
  "tiny",
  "tiniest",
  "small",
  "smallest",
  "big",
  "biggest",
  "huge",
  "largest",
  "massive",
  "enormous",
  "giant",
  "miniature"
]);
function isMegaDigitToken(token) {
  return /^\d{7,}$/.test(token);
}
function scaleWordsFromText(text) {
  const lower = text.toLowerCase();
  return ["trillion", "billion", "million", "thousand"].filter(
    (scale) => lower.includes(scale)
  );
}
function researchTokensFromText(text) {
  const tokens = matchTokens(text).filter(
    (token) => !QUERY_STOP2.has(token) && !isMegaDigitToken(token)
  );
  for (const scale of scaleWordsFromText(text)) {
    if (!tokens.includes(scale)) tokens.push(scale);
  }
  return tokens;
}
function phraseInTitle(phrase, title) {
  return titleMatchesEntityPhrase(title, phrase);
}
function isGenericGeoEntity(phrase) {
  const norm = phrase.trim().toLowerCase().replace(/^the\s+/, "");
  return norm === "united states" || norm === "u.s." || norm === "u.s" || norm === "united kingdom" || norm === "uk" || norm === "u.k.";
}
function personEntityPhrases(entities) {
  return entities.filter((phrase) => {
    const stripped = phrase.replace(/^The\s+/i, "").trim();
    if (isGenericGeoEntity(stripped)) return false;
    if (/\b(?:candidate|election|campaign|independent|presidential|spider|spiders|widow)\b/i.test(stripped)) {
      return false;
    }
    const parts = stripped.split(/\s+/).filter(Boolean);
    if (parts.length < 2) return false;
    return parts.every((part) => /^[A-Z\p{L}]/u.test(part));
  });
}
function tangentialPolicyRejectsHit(claimText, hitTitle, entities) {
  const people = personEntityPhrases(entities);
  if (people.length === 0) return false;
  if (!/\b(?:president|presidency|governor|senator|candidate|prime minister)\b/i.test(claimText)) {
    return false;
  }
  const title = hitTitle.toLowerCase();
  const looksLikePolicy = /\b(?:act|policy|relations|treaty|agreement|sanctions)\b/i.test(hitTitle);
  if (!looksLikePolicy) return false;
  const primary = people[0];
  const nameParts = primary.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((p) => p.length > 2);
  if (nameParts.some((part) => title.includes(part))) return false;
  return true;
}
function surnameOnlyInstitutionRejectsHit(claimText, hitTitle, entities) {
  const people = personEntityPhrases(entities);
  if (people.length === 0) return false;
  const title = hitTitle.toLowerCase();
  if (/\b(?:school|university|college|library|museum|airport|highway|act)\b/.test(title)) {
    const primary = people[0];
    const parts = primary.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((p) => p.length > 2);
    const first = parts[0];
    const last = parts.at(-1);
    if (last && title.includes(last) && first && !title.includes(first)) return true;
  }
  return false;
}
function multiWordSubjectEntities(entities) {
  return entities.filter((e) => {
    const stripped = e.replace(/^The\s+/i, "").trim();
    return stripped.split(/\s+/).length >= 2 && !isGenericGeoEntity(stripped);
  });
}
function subjectEntitiesForMatch(claimText, entities) {
  const people = personEntityPhrases(entities);
  if (people.length > 0) return people;
  const multi = multiWordSubjectEntities(entities);
  if (multi.length > 0) return multi;
  return entities.filter((e) => e.split(/\s+/).length >= 1 && !isGenericGeoEntity(e.replace(/^The\s+/i, "")));
}
function hitTitleMatchesSubject(hit, claimText, entities) {
  const multi = subjectEntitiesForMatch(claimText, entities);
  const singles = entities.map((e) => e.replace(/^The\s+/i, "").trim()).filter((e) => e.split(/\s+/).length === 1 && e.length > 3 && !isGenericGeoEntity(e));
  if (multi.length === 0 && singles.length > 0) {
    const hay = normalizeMatchHaystack(hit.title ?? "");
    return singles.some((word) => {
      const w = word.toLowerCase();
      const stem = w.replace(/s$/, "");
      return hay.includes(w) || stem.length > 3 && hay.includes(stem);
    });
  }
  if (multi.length === 0) return true;
  const title = hit.title ?? "";
  if (/^list of\b/i.test(title) && !/\blist of\b/i.test(claimText)) return false;
  if (/\bmay refer to:\b/i.test(hit.content ?? "")) return false;
  if (multi.some((phrase) => phraseInTitle(phrase, title))) return true;
  const personPhrase = multi.find((phrase) => personEntityPhrases([phrase]).length > 0);
  if (personPhrase) {
    const surname = personPhrase.replace(/^The\s+/i, "").trim().split(/\s+/).filter((part) => part.length > 2).at(-1)?.toLowerCase();
    if (surname && normalizeMatchHaystack(title).includes(surname)) return true;
  }
  const primary = multi[0];
  const bodyHay = normalizeMatchHaystack(`${title} ${hit.content ?? ""}`);
  const parts = primary.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((p) => p.length > 2);
  if (parts.length >= 2) {
    const matched = parts.filter((part) => bodyHay.includes(part));
    const required = Math.max(2, Math.ceil(parts.length * 0.66));
    if (matched.length >= required) return true;
  }
  return false;
}
function incompleteEntityInHit(hit, claimText, entities) {
  const multi = subjectEntitiesForMatch(claimText, entities)[0];
  if (!multi) return false;
  const parts = multi.toLowerCase().replace(/^the\s+/, "").split(/[^\p{L}\p{N}]+/u).filter((p) => p.length > 2);
  if (parts.length < 2) return false;
  const hay = normalizeMatchHaystack(`${hit.title ?? ""} ${hit.content ?? ""}`);
  const matched = parts.filter((part) => hay.includes(part));
  if (matched.length === parts.length) return false;
  if (phraseInTitle(multi, hit.title ?? "") || phraseInHaystack(multi, hay)) return false;
  const required = Math.max(2, Math.ceil(parts.length * 0.66));
  if (matched.length >= required) return false;
  return true;
}
function partialEntityHomonymRejectsHit(hit, claimText, entities) {
  const multi = subjectEntitiesForMatch(claimText, entities)[0];
  if (!multi) return false;
  const title = hit.title ?? "";
  if (phraseInTitle(multi, title) || phraseInHaystack(multi, `${title} ${hit.content ?? ""}`)) {
    return false;
  }
  const entityParts = multi.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((p) => p.length > 2);
  const matched = entityParts.filter((p) => normalizeMatchHaystack(title).includes(p));
  if (matched.length === 0) return false;
  if (matched.length >= Math.ceil(entityParts.length / 2)) return false;
  return true;
}
function genericOfficeRejectsHit(claimText, hitTitle) {
  const title = hitTitle.trim().toLowerCase();
  if (title === "president of the united states" || title === "list of presidents of the united states") {
    return personEntityPhrases(claimSubjectPhrases(claimText)).length > 0;
  }
  return false;
}
function tangentialElectionYearReject(claimText, hitTitle) {
  if (!/\b(?:candidate|election|campaign|\bran\b)/i.test(claimText)) return false;
  if (/\bvice presidential\b/i.test(hitTitle) && /\bpresidential\b/i.test(claimText) && !/\bvice\b/i.test(claimText)) {
    return true;
  }
  const claimYears = digitizeNumbers(claimText).match(/\b(?:19|20)\d{2}\b/g) ?? [];
  const titleYears = hitTitle.match(/\b(?:19|20)\d{2}\b/g) ?? [];
  if (claimYears.length > 0 && titleYears.length > 0) {
    return !titleYears.some((year) => claimYears.some((cy) => cy === year));
  }
  return false;
}
function tangentialEpisodeRejectsHit(claimText, hitTitle, entities) {
  if (!episodeTitleWithoutClaimContext(hitTitle, claimText)) return false;
  const multi = personEntityPhrases(entities)[0] ?? entities.find((e) => e.split(/\s+/).length >= 2 && !isGenericGeoEntity(e.replace(/^The\s+/i, "")));
  if (!multi) return false;
  const surname = multi.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((p) => p.length > 2).at(-1);
  if (!surname || !hitTitle.toLowerCase().includes(surname)) return false;
  if (/\b(?:presidency of|presidential campaign|presidential election)\b/i.test(hitTitle)) {
    return false;
  }
  return true;
}
function anchorTokensForRelevance(claimText, discourse) {
  const claimTokens = researchTokensFromText(claimText);
  const extra = discourse?.anchors?.filter((t) => !QUERY_STOP2.has(t)) ?? [];
  const merged = [
    .../* @__PURE__ */ new Set([
      ...discourse?.primaryAnchor ? [discourse.primaryAnchor] : [],
      ...claimTokens,
      ...extra
    ])
  ];
  return merged.filter((token) => token.length > 1);
}
function entitiesForClaim(claimText) {
  return claimSubjectPhrases(claimText);
}
function primaryEntityForClaim(claimText) {
  const entities = entitiesForClaim(claimText);
  const people = personEntityPhrases(entities);
  if (people.length > 0) return people[0];
  return entities.find((e) => !isGenericGeoEntity(e.replace(/^The\s+/i, "")) && e.split(/\s+/).length >= 2) ?? entities[0];
}
function scoreHitRelevance(hit, claimText, discourse) {
  const entities = entitiesForClaim(claimText);
  const entity = primaryEntityForClaim(claimText) ?? entities[0] ?? "";
  if (/^list of\b/i.test((hit.title ?? "").trim()) && !/\blist of\b/i.test(claimText)) return 0;
  if (/\bwonder\b/i.test(hit.title ?? "") && !/\bwonder\b/i.test(claimText)) return 0;
  if (genericOfficeRejectsHit(claimText, hit.title ?? "")) return 0;
  if (incompleteEntityInHit(hit, claimText, entities)) return 0;
  if (partialEntityHomonymRejectsHit(hit, claimText, entities)) return 0;
  if (tangentialPolicyRejectsHit(claimText, hit.title ?? "", entities)) return 0;
  if (surnameOnlyInstitutionRejectsHit(claimText, hit.title ?? "", entities)) return 0;
  if (tangentialEpisodeRejectsHit(claimText, hit.title ?? "", entities)) return 0;
  if (tangentialElectionYearReject(claimText, hit.title ?? "")) return 0;
  if (discourse?.primaryAnchor) {
    const anchorSet = [
      discourse.primaryAnchor,
      ...discourse.anchors ?? [],
      ...discourse.dominantEntities ?? []
    ].map((a) => a.toLowerCase()).filter((a) => a.length > 2);
    const hay2 = normalizeMatchHaystack(`${hit.title ?? ""} ${hit.content ?? ""}`);
    if (!anchorSet.some((anchor) => hay2.includes(anchor))) return 0;
  }
  if (!hitTitleMatchesSubject(hit, claimText, entities)) return 0;
  let articleScore = scoreArticleForClaim(
    hit.title ?? "",
    hit.content ?? "",
    claimText,
    entity
  );
  if (discourse?.primaryAnchor) {
    const anchor = discourse.primaryAnchor.toLowerCase();
    if (normalizeMatchHaystack(hit.title ?? "").includes(anchor)) {
      articleScore += 32;
    }
  }
  if (articleScore < MIN_ARTICLE_MATCH_SCORE) return 0;
  const anchors = anchorTokensForRelevance(claimText, discourse);
  if (anchors.length === 0) return articleScore / 100;
  const hay = normalizeMatchHaystack(`${hit.title ?? ""} ${hit.content ?? ""}`);
  const anchorHits = anchors.filter((token) => hay.includes(token));
  return anchorHits.length / anchors.length * 0.35 + articleScore / 100 * 0.65;
}
function filterRelevantHits(hits, claimText, discourse, minScore = 0.2) {
  return hits.filter((hit) => scoreHitRelevance(hit, claimText, discourse) >= minScore);
}
function rankSubjectHits(hits, claimText) {
  const entity = primaryEntityForClaim(claimText) ?? "";
  if (!entity || hits.length <= 1) return hits;
  return [...hits].sort((a, b) => {
    const aScore = scoreArticleForClaim(a.title ?? "", a.content ?? "", claimText, entity);
    const bScore = scoreArticleForClaim(b.title ?? "", b.content ?? "", claimText, entity);
    return bScore - aScore;
  });
}
function hitHasCitableSnippet(hit) {
  const title = (hit.title ?? "").trim();
  let content = cleanWikipediaSnippet((hit.content ?? "").trim(), title);
  if (content && isSnippetFragment(content)) content = "";
  return !!(content && isMeaningfulFactText(content, title));
}
function pickBestCitableHit(hits, claimText) {
  if (hits.length === 0) return [];
  const ranked = rankSubjectHits(hits, claimText);
  const chosen = ranked.find((hit) => hitHasCitableSnippet(hit));
  return chosen ? [chosen] : [];
}

// pipeline/wikipedia.ts
async function fetchArticleBlurbs(titles, fetchImpl) {
  const unique = [...new Set(titles.map((t) => t.trim()).filter(Boolean))];
  const out = /* @__PURE__ */ new Map();
  if (unique.length === 0) return out;
  const CHUNK = 15;
  for (let i = 0; i < unique.length; i += CHUNK) {
    const chunk = unique.slice(i, i + CHUNK);
    const response = await wikiFetch(
      wikiApiUrl({
        action: "query",
        prop: "description|extracts",
        exintro: "1",
        explaintext: "1",
        redirects: "1",
        titles: chunk.join("|")
      }),
      fetchImpl
    );
    if (!response.ok) continue;
    const body = await response.json();
    for (const page of Object.values(body.query?.pages ?? {})) {
      const title = page?.title?.trim();
      if (!title) continue;
      out.set(title.toLowerCase(), {
        description: page.description?.trim() ?? "",
        extract: page.extract?.trim() ?? ""
      });
    }
  }
  return out;
}
async function searchTitlesForPhrase(phrase, claimText, fetchImpl, limit = 8) {
  const digitized = digitizeNumbers(claimText);
  const tokens = salienceTokensFromClaim(digitized).slice(0, 6);
  const query = [`"${phrase}"`, ...tokens].filter(Boolean).join(" ").slice(0, 280);
  const response = await wikiFetch(
    wikiApiUrl({
      action: "query",
      list: "search",
      srsearch: query,
      srlimit: String(limit),
      srprop: "snippet"
    }),
    fetchImpl
  );
  if (!response.ok) return [];
  const body = await response.json();
  return (body.query?.search ?? []).map((r) => r.title?.trim() ?? "").filter(Boolean);
}
async function pickBestCandidateTitle(candidates, phrase, claimText, fetchImpl) {
  const blurbs = await fetchArticleBlurbs(candidates, fetchImpl);
  let bestTitle = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const title of candidates) {
    const blurb = blurbs.get(title.toLowerCase());
    const body = `${blurb?.description ?? ""} ${blurb?.extract ?? ""}`.trim();
    const score = scoreArticleForClaim(title, body, claimText, phrase);
    if (score > bestScore) {
      bestScore = score;
      bestTitle = title;
    }
  }
  if (!bestTitle || bestScore < MIN_ARTICLE_MATCH_SCORE) return null;
  return { title: bestTitle, score: bestScore };
}
var titleResolveCache = /* @__PURE__ */ new Map();
async function resolveWikipediaTitle(phrase, claimText, fetchImpl) {
  const key = `${phrase.toLowerCase()}::${claimText.toLowerCase().slice(0, 120)}`;
  if (titleResolveCache.has(key)) return titleResolveCache.get(key) ?? null;
  const lookup = await wikiFetch(
    wikiApiUrl({
      action: "query",
      titles: phrase.trim(),
      redirects: "1",
      prop: "pageprops",
      ppprop: "disambiguation"
    }),
    fetchImpl
  );
  if (!lookup.ok) return null;
  const lookupBody = await lookup.json();
  const pages = lookupBody.query?.pages ?? {};
  const page = Object.values(pages)[0];
  if (!page?.title || page.missing !== void 0) {
    const fromSearch2 = await searchTitlesForPhrase(phrase.trim(), claimText, fetchImpl);
    const picked2 = await pickBestCandidateTitle(fromSearch2, phrase.trim(), claimText, fetchImpl);
    titleResolveCache.set(key, picked2?.title ?? null);
    return picked2?.title ?? null;
  }
  const canonical = page.title.trim();
  if (!page.pageprops?.disambiguation) {
    const blurbs = await fetchArticleBlurbs([canonical], fetchImpl);
    const blurb = blurbs.get(canonical.toLowerCase());
    const body = `${blurb?.description ?? ""} ${blurb?.extract ?? ""}`.trim();
    const score = scoreArticleForClaim(canonical, body, claimText, phrase);
    const overlap = body ? claimTokenOverlap(claimText, body) : 0;
    if (score >= MIN_ARTICLE_MATCH_SCORE && (overlap >= 0.06 || body.length >= 100)) {
      titleResolveCache.set(key, canonical);
      return canonical;
    }
  }
  const linksRes = await wikiFetch(
    wikiApiUrl({
      action: "query",
      titles: canonical,
      prop: "links",
      pllimit: "50",
      plnamespace: "0"
    }),
    fetchImpl
  );
  let linkPage;
  if (linksRes.ok) {
    const linksBody = await linksRes.json();
    linkPage = Object.values(linksBody.query?.pages ?? {})[0];
  }
  const fromLinks = (linkPage?.links ?? []).map((l) => l.title).filter(Boolean);
  const fromSearch = await searchTitlesForPhrase(phrase.trim(), claimText, fetchImpl);
  const candidates = [.../* @__PURE__ */ new Set([...fromSearch, ...fromLinks])].slice(0, 24);
  const picked = await pickBestCandidateTitle(candidates, phrase.trim(), claimText, fetchImpl);
  const resolved = picked?.title ?? null;
  titleResolveCache.set(key, resolved);
  return resolved;
}
function wikipediaUrlForTitle(title) {
  return `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
}
async function wikipediaHitFromTitle(title, fetchImpl, subjectHint) {
  const response = await fetchImpl(
    wikiApiUrl({
      action: "query",
      prop: "extracts|pageprops",
      ppprop: "disambiguation",
      exintro: "1",
      explaintext: "1",
      redirects: "1",
      titles: title
    })
  );
  if (!response.ok) return null;
  const body = await response.json();
  const page = Object.values(body.query?.pages ?? {}).find((p) => p?.title && p.missing === void 0);
  if (!page?.title) return null;
  if (page.pageprops?.disambiguation !== void 0) return null;
  const extract = page.extract?.trim() ?? "";
  const hint = subjectHint?.trim() || page.title;
  const sentence = extract ? pickBestCitationSentence(extract, hint) || cleanWikipediaSnippet(extract, hint) : "";
  const content = sentence || extract;
  if (!content || !isMeaningfulFactText(content, page.title)) return null;
  return {
    title: page.title,
    url: wikipediaUrlForTitle(page.title),
    content
  };
}
function mergeSearchHits(primary, extra) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const hit of [...primary, ...extra]) {
    const url = hit.url?.trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(hit);
  }
  return out;
}
function stripHtml(value) {
  return value.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
}
function wikiApiUrl(params) {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  url.searchParams.set("format", "json");
  url.searchParams.set("origin", "*");
  return url.toString();
}
async function enrichHitsWithExtracts(hits, fetchImpl, subjectHint, claimText) {
  const titled = hits.filter((hit) => hit.title?.trim());
  if (titled.length === 0) return hits;
  const titles = titled.map((hit) => hit.title.trim()).slice(0, 5);
  const response = await fetchImpl(
    wikiApiUrl({
      action: "query",
      prop: "extracts",
      exintro: "1",
      explaintext: "1",
      redirects: "1",
      titles: titles.join("|")
    })
  );
  if (!response.ok) return hits;
  const body = await response.json();
  const pages = body.query?.pages ?? {};
  const extractByTitle = /* @__PURE__ */ new Map();
  for (const page of Object.values(pages)) {
    const title = page?.title?.trim();
    const extract = page?.extract?.trim();
    if (title && extract) extractByTitle.set(title.toLowerCase(), extract);
  }
  return hits.map((hit) => {
    const title = hit.title?.trim();
    if (!title) return hit;
    const extract = extractByTitle.get(title.toLowerCase());
    if (!extract || !isMeaningfulFactText(extract, title)) return hit;
    const hint = subjectHint ?? title;
    const sentence = pickBestCitationSentence(extract, hint, claimText) || cleanWikipediaSnippet(extract, hint);
    if (!sentence || !isMeaningfulFactText(sentence, title)) return hit;
    return { ...hit, content: sentence };
  });
}
async function wikiFetch(url, fetchImpl, attempt = 0) {
  const response = await fetchImpl(url);
  if (response.status === 429 && attempt < 3) {
    await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    return wikiFetch(url, fetchImpl, attempt + 1);
  }
  return response;
}
var WikipediaSearchProvider = class {
  constructor(fetchImpl = fetch) {
    this.fetchImpl = fetchImpl;
  }
  fetchImpl;
  id = "wikipedia";
  async search(query, maxResults) {
    const url = new URL("https://en.wikipedia.org/w/api.php");
    url.searchParams.set("action", "query");
    url.searchParams.set("list", "search");
    url.searchParams.set("srsearch", query.slice(0, 300));
    url.searchParams.set("srlimit", String(Math.min(Math.max(maxResults, 1), 20)));
    url.searchParams.set("srprop", "snippet");
    url.searchParams.set("format", "json");
    url.searchParams.set("origin", "*");
    url.searchParams.set("utf8", "1");
    const response = await wikiFetch(url.toString(), this.fetchImpl);
    if (!response.ok) throw new Error(`Wikipedia search failed: HTTP ${response.status}`);
    const body = await response.json();
    return (body.query?.search ?? []).filter((row) => row.title).map((row) => {
      const title = row.title.replace(/ /g, "_");
      return {
        title: row.title,
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}`,
        content: stripHtml(row.snippet ?? "")
      };
    });
  }
};

// pipeline/stages.ts
var stopWords = /* @__PURE__ */ new Set([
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
  "were"
]);
var topicTitleJunk = /* @__PURE__ */ new Set([
  "wonder",
  "wondering",
  "interesting",
  "species",
  "really",
  "very",
  "they",
  "them",
  "their",
  "there"
]);
function normalizeClaim(text) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}
function contentTokens(text) {
  return normalizeClaim(text).split(" ").filter((token) => token.length > 2 && !stopWords.has(token));
}
var TRAILING_ABBREVIATION2 = /\b(?:Mr|Mrs|Ms|Dr|St|Sr|Jr|Gov|Sen|Rep|Gen|Lt|Col|Prof|Mt|vs)\.$/i;
function joinAbbreviations(parts) {
  const out = [];
  for (const part of parts.filter(Boolean)) {
    const last = out.at(-1);
    if (last !== void 0 && TRAILING_ABBREVIATION2.test(last)) out[out.length - 1] = `${last} ${part}`;
    else out.push(part);
  }
  return out;
}
var HeuristicClaimExtractor = class {
  carry = "";
  carrySegment;
  nextId = 1;
  /** Last proper-noun phrase from a kept claim (for question pronoun resolution). */
  lastEntityPhrase = "";
  sentenceSegmenter = new Intl.Segmenter("en", {
    granularity: "sentence"
  });
  async extract(segments, _context) {
    const claims = [];
    for (const segment of segments) {
      if (this.carry && this.carrySegment && this.carrySegment.speaker !== segment.speaker) {
        const claim = this.toClaim(this.carry, this.carrySegment);
        if (claim) claims.push(claim);
        this.carry = "";
        this.carrySegment = void 0;
      }
      const startSegment = this.carry && this.carrySegment ? this.carrySegment : segment;
      const combined = `${this.carry} ${segment.text}`.trim();
      const sentences = joinAbbreviations(
        [...this.sentenceSegmenter.segment(combined)].map(({ segment: sentence }) => sentence.trim())
      );
      const complete = sentences.filter((sentence) => /[.!?]["')\]]?$/.test(sentence));
      this.carry = sentences.filter((sentence) => !/[.!?]["')\]]?$/.test(sentence)).at(-1) ?? "";
      this.carrySegment = this.carry ? segment : void 0;
      for (const sentence of complete) {
        const claim = this.toClaim(sentence.trim(), {
          ...segment,
          startMs: Math.min(startSegment.startMs, segment.startMs)
        });
        if (claim) claims.push(claim);
      }
    }
    return claims;
  }
  async flush(context) {
    if (!this.carry) return [];
    const text = this.carry;
    const speaker = this.carrySegment?.speaker;
    this.carry = "";
    this.carrySegment = void 0;
    const claim = this.toClaim(text, {
      startMs: context.mediaTimeMs,
      endMs: context.mediaTimeMs,
      text,
      speaker
    });
    return claim ? [claim] : [];
  }
  counts = { sentences: 0, dropped: {} };
  stats() {
    return { sentences: this.counts.sentences, dropped: { ...this.counts.dropped } };
  }
  toClaim(text, segment) {
    this.counts.sentences += 1;
    let claimText = text;
    let derivedFromQuestion = false;
    const rewrite = rewriteQuestionToClaim(text, this.lastEntityPhrase || void 0);
    if (rewrite) {
      if ("unresolved" in rewrite) {
        this.counts.dropped["question-unresolved"] = (this.counts.dropped["question-unresolved"] ?? 0) + 1;
        return void 0;
      }
      claimText = rewrite.text;
      derivedFromQuestion = rewrite.derivedFromQuestion;
    }
    const verdict = classifyClaim(claimText, { moderator: segment.speakerRole === "moderator" });
    if (!verdict.keep) {
      const reason = verdict.reason ?? "other";
      this.counts.dropped[reason] = (this.counts.dropped[reason] ?? 0) + 1;
      return void 0;
    }
    if (verdict.curiosity) {
      this.counts.dropped.curiosity = (this.counts.dropped.curiosity ?? 0) + 1;
    }
    const subjectLead = claimText.match(/^(.+?)\s+are\b/iu)?.[1]?.trim();
    const entities = extractEntityPhrases(claimText);
    if (subjectLead && subjectLead.split(/\s+/).length >= 2) {
      this.lastEntityPhrase = subjectLead;
    } else if (entities[0]) {
      this.lastEntityPhrase = entities[0];
    }
    return {
      id: `claim-${this.nextId++}`,
      text: claimText,
      normalized: normalizeClaim(claimText),
      startMs: segment.startMs,
      endMs: segment.endMs,
      ...segment.speaker ? { speaker: segment.speaker } : {},
      ...segment.speakerConfidence !== void 0 ? { speakerConfidence: segment.speakerConfidence } : {},
      type: verdict.type,
      checkable: verdict.checkable,
      ...derivedFromQuestion ? { derivedFromQuestion: true } : {}
    };
  }
};
var TOPIC_TITLE_MAX = 56;
var MERGE_JACCARD = 0.34;
var MERGE_JACCARD_DISJOINT = 0.4;
var HeuristicTopicGrouper = class {
  async group(claim, topics, context) {
    const tokens = [...new Set(contentTokens(claim.text))];
    const claimEntities = entityPhrasesToTokens(extractEntityPhrases(claim.text));
    let best;
    for (const topic2 of topics) {
      const union = /* @__PURE__ */ new Set([...tokens, ...topic2.tokens]);
      const overlap = tokens.filter((token) => topic2.tokens.includes(token));
      const score = union.size ? overlap.length / union.size : 0;
      const topicEntities = entityPhrasesToTokens(
        extractEntityPhrases(topic2.title.replace(/\s+/g, " "))
      );
      if (!best || score > best.score) best = { topic: topic2, score, topicEntities };
    }
    const disjoint = !!best && claimEntities.length > 0 && best.topicEntities.length > 0 && !claimEntities.some((t) => best.topicEntities.includes(t));
    const mergeThreshold = disjoint ? MERGE_JACCARD_DISJOINT : MERGE_JACCARD;
    if (best && best.score >= mergeThreshold) {
      best.topic.claimIds.push(claim.id);
      best.topic.tokens = [.../* @__PURE__ */ new Set([...best.topic.tokens, ...tokens])];
      return best.topic;
    }
    const entityPhrases = extractEntityPhrases(claim.text);
    const titleTokens = tokens.filter((token) => !topicTitleJunk.has(token));
    const stem = titleTokens.length > 0 ? titleTokens : tokens.filter((token) => token !== "wonder" && token !== "wondering");
    let title;
    if (entityPhrases[0] && entityPhrases[0].length >= 3) {
      title = entityPhrases[0].length > TOPIC_TITLE_MAX ? `${entityPhrases[0].slice(0, TOPIC_TITLE_MAX - 1).trimEnd()}\u2026` : entityPhrases[0];
    } else {
      const anchor = context?.discourse?.primaryAnchor;
      if (anchor && !topicTitleJunk.has(anchor)) {
        const cap = anchor[0]?.toUpperCase() + anchor.slice(1);
        const rest = stem.filter((token) => token !== anchor).slice(0, 2).map((token) => token[0]?.toUpperCase() + token.slice(1));
        title = rest.length ? `${cap} ${rest.join(" ")}` : cap;
      } else if (stem.length > 0) {
        title = stem.slice(0, 3).map((token) => token[0]?.toUpperCase() + token.slice(1)).join(" ");
      } else {
        title = displayPageTitle("", claim.text).slice(0, TOPIC_TITLE_MAX);
      }
    }
    const topic = {
      id: `topic-${topics.length + 1}`,
      title,
      tokens,
      claimIds: [claim.id]
    };
    topics.push(topic);
    return topic;
  }
};
function isCitedFact(fact) {
  if (!fact.sourceUrl) return false;
  try {
    const url = new URL(fact.sourceUrl);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
function escapeHtml(value) {
  return value.replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
  );
}
var HEADLINE_MAX = 56;
function displayPageTitle(topicTitle, claimText) {
  const title = topicTitle.trim();
  const claim = claimText.trim();
  if (!title || !claim) return title || claim;
  const words = title.split(/\s+/).filter(Boolean);
  if (words.length === 0) return title;
  if (words.length <= 4) {
    const allTitleCase = words.every((word) => /^[A-Z]/.test(word));
    if (allTitleCase && claim.length > title.length + 6) {
      const short = claim.length > HEADLINE_MAX ? `${claim.slice(0, HEADLINE_MAX - 1).trimEnd()}\u2026` : claim;
      return short;
    }
  }
  if (words.length > 4) return title;
  const titleNorm = normalizeClaim(title);
  const claimNorm = normalizeClaim(claim);
  const titleLooksStemmed = claimNorm.length > titleNorm.length + 10 && (claimNorm.includes(titleNorm) || words.every((word) => claimNorm.includes(normalizeClaim(word))));
  if (!titleLooksStemmed) return title;
  return claim.length > HEADLINE_MAX ? `${claim.slice(0, HEADLINE_MAX - 1).trimEnd()}\u2026` : claim;
}
function pageClaim(claim) {
  return {
    id: claim.id,
    text: claim.text,
    startMs: claim.startMs,
    ...claim.speaker ? { speaker: claim.speaker } : {}
  };
}
function formatClock(ms) {
  const total = Math.max(0, Math.floor(ms / 1e3));
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}
function deckHeadline(page) {
  const claim = (page.currentClaim ?? "").trim();
  const title = (page.title ?? "").trim();
  if (!claim) return title;
  if (!title || title.endsWith("\u2026") || claim.length > title.length + 4) return claim;
  return title;
}
function deckClaimRedundant(title, claim) {
  const headline = title.trim();
  const spoken = claim.trim();
  if (!headline || !spoken) return false;
  if (spoken === headline) return true;
  const headlineStem = headline.replace(/…$/u, "").trimEnd();
  if (spoken.startsWith(headlineStem)) return true;
  return normalizeClaim(headlineStem) === normalizeClaim(spoken);
}
var HtmlPageBuilder = class {
  async build(input) {
    const facts = input.facts.filter(isCitedFact);
    const page = input.existingPage ? {
      ...input.existingPage,
      currentClaim: input.claim.text,
      currentSpeaker: input.claim.speaker,
      claimIds: [...input.existingPage.claimIds, input.claim.id],
      claims: [...input.existingPage.claims, pageClaim(input.claim)],
      facts: [...input.existingPage.facts, ...facts].filter(
        (fact, index, all) => all.findIndex(
          (candidate) => candidate.text === fact.text && candidate.sourceUrl === fact.sourceUrl
        ) === index
      ),
      updatedAtMs: input.claim.endMs
    } : {
      id: `page-${input.topic.id}`,
      topicId: input.topic.id,
      title: displayPageTitle(input.topic.title, input.claim.text),
      currentClaim: input.claim.text,
      currentSpeaker: input.claim.speaker,
      claimIds: [input.claim.id],
      claims: [pageClaim(input.claim)],
      facts,
      createdAtMs: input.claim.endMs,
      updatedAtMs: input.claim.endMs
    };
    return {
      page,
      offeredFacts: input.facts.length,
      citedFacts: facts.length
    };
  }
  render(pages, timeline) {
    const sections = pages.map(
      (page, index) => {
        const headline = deckHeadline(page);
        const showClaim = Boolean(page.currentClaim?.trim()) && !deckClaimRedundant(headline, page.currentClaim);
        return `<section id="${escapeHtml(page.id)}" class="deck-page page">
  <p class="eyebrow">Topic ${index + 1} of ${pages.length}</p>
  <h1>${escapeHtml(headline)}</h1>${showClaim ? `
  <p class="claim">${escapeHtml(page.currentClaim)}</p>` : ""}${page.currentSpeaker ? `
  <p class="speaker">Said by ${escapeHtml(page.currentSpeaker)}</p>` : ""}${page.claims.length > 1 ? `
  <h2>Claims on this topic</h2>
  <ol class="claims">${page.claims.map(
          (claim) => `<li><time>${formatClock(claim.startMs)}</time> ${claim.speaker ? `<strong>${escapeHtml(claim.speaker)}:</strong> ` : ""}${escapeHtml(claim.text)}</li>`
        ).join("")}</ol>` : ""}
  <h2>Cited facts</h2>
  <ul>${page.facts.slice(0, 5).map((fact) => {
          const meta = [];
          if (fact.publisher) meta.push(escapeHtml(fact.publisher));
          if (fact.sourceTitle && !fact.publisher) meta.push(escapeHtml(fact.sourceTitle));
          if (fact.rating) meta.push(`Rating: ${escapeHtml(fact.rating)}`);
          const metaHtml = meta.length > 0 ? ` <span class="source-meta">(${meta.join(", ")})</span>` : "";
          const label = fact.provider === "google-fact-check" ? "Fact check" : "Source";
          return `<li>${escapeHtml(fact.text)}${metaHtml} <a href="${escapeHtml(fact.sourceUrl)}">${label}</a></li>`;
        }).join("")}</ul>
</section>`;
      }
    ).join("\n");
    const markers = timeline.filter((event) => event.type.startsWith("page-")).map(
      (event) => `<li><time>${(event.mediaMs / 1e3).toFixed(1)}s</time> ${escapeHtml(event.detail)}${event.claim ? `<br><span class="said">${event.speaker ? `<strong>${escapeHtml(event.speaker)}:</strong> ` : ""}${escapeHtml(event.claim)}</span>` : ""}</li>`
    ).join("");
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
  .deck-page h1 { font-size: clamp(1.35rem, 3vw, 1.75rem); font-weight: 700; letter-spacing: -0.02em; margin: 0.35rem 0 0.75rem; }
  .deck-page h2 { font-family: var(--mono); font-size: 0.72rem; letter-spacing: 0.12em; text-transform: uppercase; color: var(--muted); margin: 1.35rem 0 0.5rem; font-weight: 650; }
  .deck-page .claim { font-size: clamp(1.15rem, 2.5vw, 1.45rem); max-width: 40rem; line-height: 1.4; }
  .deck-page .eyebrow { font-family: var(--mono); font-size: 0.68rem; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); }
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
  .deck-nav button { font: inherit; font-weight: 650; min-height: 2.75rem; padding: 0.55rem 1.1rem; border: 1px solid var(--line); background: var(--paper); cursor: pointer; }
  .deck-nav button:hover { background: var(--ink); color: var(--paper); border-color: var(--ink); }
  .deck-back { font-size: 0.72rem; }
</style></head>
<body class="cntxt-shell deck-shell">
<header class="cntxt-top">
  <div class="cntxt-top__inner">
    <a class="cntxt-brand" href="../../">CNTXT</a>
    <nav aria-label="Deck">
      <ul class="cntxt-top__nav">
        <li><a class="cntxt-link deck-back" href="index.html">\u2190 Workspace</a></li>
      </ul>
    </nav>
  </div>
</header>
<main class="cntxt-main deck-main">${sections || '<section class="deck-page page"><h1>No topics yet</h1></section>'}
<section class="deck-timeline timeline" aria-labelledby="timeline-heading"><h1 id="timeline-heading">Chronological timeline</h1><ol>${markers}</ol></section></main>
<nav class="deck-nav" aria-label="Slide navigation"><button type="button" id="deck-prev">Previous</button><button type="button" id="deck-next">Next</button></nav>
<script>const pages=[...document.querySelectorAll(".deck-page")];let current=0;function activeIndex(){const probe=window.scrollY+window.innerHeight*0.38;let idx=0,dist=Infinity;pages.forEach((el,i)=>{const d=Math.abs(el.offsetTop-probe);if(d<dist){dist=d;idx=i;}});return idx;}function move(step){current=Math.max(0,Math.min(pages.length-1,current+step));const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;pages[current]?.scrollIntoView({behavior:reduced?"auto":"smooth",block:"start"});}document.getElementById("deck-prev")?.addEventListener("click",()=>move(-1));document.getElementById("deck-next")?.addEventListener("click",()=>move(1));document.addEventListener("keydown",(e)=>{if(e.key==="ArrowRight"||e.key==="PageDown"||e.key===" "){e.preventDefault();move(1);}if(e.key==="ArrowLeft"||e.key==="PageUp"){e.preventDefault();move(-1);}});window.addEventListener("scroll",()=>{current=activeIndex();},{passive:true});const rawHash=location.hash.slice(1);if(rawHash){const id=decodeURIComponent(rawHash);const target=document.getElementById(id);if(target&&pages.includes(target)){current=pages.indexOf(target);requestAnimationFrame(()=>target.scrollIntoView({behavior:"auto",block:"start"}));}}<\/script>
</body></html>`;
  }
};

// pipeline/research.ts
var SNIPPET_MAX = 280;
var QUERY_MAX = 400;
var RESEARCH_QUERY_STOP = /* @__PURE__ */ new Set([
  "wonder",
  "wondering",
  "interesting",
  "species",
  "really",
  "very",
  "just",
  "maybe",
  "like",
  "think",
  "know",
  "said",
  "located",
  "location",
  "where",
  "they",
  "them",
  "their",
  "there",
  "tiny",
  "tiniest",
  "small",
  "smallest",
  "big",
  "biggest",
  "huge",
  "largest",
  "massive",
  "enormous",
  "giant",
  "miniature"
]);
function isMegaDigitToken2(token) {
  return /^\d{7,}$/.test(token);
}
function scaleWordsFromText2(text) {
  const lower = text.toLowerCase();
  return ["trillion", "billion", "million", "thousand"].filter(
    (scale) => lower.includes(scale)
  );
}
function researchTokensFromText2(text) {
  const tokens = matchTokens(text).filter(
    (token) => !RESEARCH_QUERY_STOP.has(token) && !isMegaDigitToken2(token)
  );
  for (const scale of scaleWordsFromText2(text)) {
    if (!tokens.includes(scale)) tokens.push(scale);
  }
  return tokens;
}
function stripCuriosityPrefix(text) {
  return text.replace(/^\s*(?:i|we)\s+wonder(?:ing)?\s*/i, "").replace(/\?["')\]]?\s*$/i, "").trim();
}
function meaningfulTokenCount(tokens) {
  return tokens.filter((t) => t.length > 2).length;
}
var NON_PERSON_PHRASE_TAIL = /(?:prizes|award|awards|treaty|budget|deficit|ocean|reef|tower|barrier|states|kingdom|union)$/i;
function looksLikePersonName(phrase, claimText) {
  const parts = phrase.replace(/^The\s+/i, "").trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return false;
  const last = parts.at(-1) ?? "";
  if (NON_PERSON_PHRASE_TAIL.test(last)) return false;
  return parts.every((part) => /^[A-Z\p{L}]/u.test(part));
}
function entityOrderInClaim(phrase, claimText) {
  const idx = claimText.toLowerCase().indexOf(phrase.toLowerCase());
  return idx < 0 ? 9999 : idx;
}
function isGenericGeoEntity2(phrase) {
  const norm = phrase.trim().toLowerCase().replace(/^the\s+/, "");
  return norm === "united states" || norm === "u.s." || norm === "u.s" || norm === "united kingdom";
}
function primaryResearchEntity(claimText) {
  const base = stripCuriosityPrefix(claimText);
  const entities = claimSubjectPhrases(base);
  const strippedEntities = entities.map((p) => p.replace(/^The\s+/i, "").trim()).filter(Boolean);
  const byClaimOrder = [...strippedEntities].sort(
    (a, b) => entityOrderInClaim(a, base) - entityOrderInClaim(b, base)
  );
  const isMeasurementPhrase = (p) => /\b(?:billion|million|trillion|thousand)\s+dollars\b/i.test(p) || /\bdollars\b/i.test(p);
  const isElectionEventPhrase = (p) => /\b(?:election|campaign|presidential)\b/i.test(p) && !looksLikePersonName(p, base);
  const multiWord = byClaimOrder.filter(
    (p) => p.split(/\s+/).length >= 2 && !isGenericGeoEntity2(p) && !isMeasurementPhrase(p) && !isElectionEventPhrase(p)
  ).sort((a, b) => {
    const aPerson = looksLikePersonName(a, base) ? 1 : 0;
    const bPerson = looksLikePersonName(b, base) ? 1 : 0;
    if (aPerson !== bPerson) return bPerson - aPerson;
    return entityOrderInClaim(a, base) - entityOrderInClaim(b, base) || b.split(/\s+/).length - a.split(/\s+/).length;
  });
  return multiWord[0] ?? byClaimOrder.find((p) => looksLikePersonName(p, base) && !isGenericGeoEntity2(p)) ?? byClaimOrder.find((p) => !isGenericGeoEntity2(p.replace(/^The\s+/i, ""))) ?? entities[0];
}
function buildIntentQuery(claim, topic, context) {
  const base = digitizeNumbers(stripCuriosityPrefix(claim.text));
  let claimTokens = researchTokensFromText2(base);
  if (context?.discourse?.primaryAnchor) {
    const anchor = context.discourse.primaryAnchor;
    if (!claimTokens.includes(anchor)) {
      claimTokens = [anchor, ...claimTokens];
    }
  }
  if (meaningfulTokenCount(claimTokens) < 1) return null;
  let primaryEntity = primaryResearchEntity(base);
  const topicTitle = topic.title.trim();
  if (primaryEntity && primaryEntity.split(/\s+/).length === 1 && topicTitle.split(/\s+/).length >= 2 && base.toLowerCase().includes(topicTitle.toLowerCase())) {
    primaryEntity = topicTitle;
  }
  const lead = primaryEntity ? `"${primaryEntity}"` : "";
  const tailTokens = claimTokens.filter((t) => {
    if (!primaryEntity) return true;
    const parts = primaryEntity.toLowerCase().split(/[^\p{L}\p{N}]+/u);
    return !parts.includes(t);
  });
  let query = [lead, tailTokens.join(" ")].filter(Boolean).join(" ").trim();
  if (!query && primaryEntity) query = `"${primaryEntity}"`;
  const title = topic.title.trim();
  if (title && !claim.text.toLowerCase().includes(title.toLowerCase())) {
    const titleTokens = researchTokensFromText2(title);
    if (titleTokens.length) query = `${query} ${titleTokens.join(" ")}`.trim();
  }
  if (meaningfulTokenCount(researchTokensFromText2(query)) < 1) return null;
  return query.length > QUERY_MAX ? `${query.slice(0, QUERY_MAX - 1)}\u2026` : query;
}
function factTextFromHit(hit) {
  const title = (hit.title ?? "").trim();
  let content = cleanWikipediaSnippet((hit.content ?? "").trim(), hit.title ?? "");
  if (content && isSnippetFragment(content)) content = "";
  if (!content || !isMeaningfulFactText(content, title)) return "";
  if (content.length <= SNIPPET_MAX) return content;
  const clipped = content.slice(0, SNIPPET_MAX);
  const lastEnd = Math.max(clipped.lastIndexOf(". "), clipped.lastIndexOf("! "), clipped.lastIndexOf("? "));
  if (lastEnd > 80) return `${clipped.slice(0, lastEnd + 1).trim()}`;
  return `${clipped.trim()}\u2026`;
}
function hitsToFacts(hits, maxFacts) {
  const seen = /* @__PURE__ */ new Set();
  const facts = [];
  for (const hit of hits) {
    if (!hit.url || seen.has(hit.url)) continue;
    seen.add(hit.url);
    const text = factTextFromHit(hit);
    if (!text) continue;
    facts.push({
      text,
      sourceUrl: hit.url,
      ...hit.title?.trim() ? { sourceTitle: hit.title.trim() } : {}
    });
    if (facts.length >= maxFacts) break;
  }
  return facts;
}
async function loadCache(path) {
  if (!path) return {};
  try {
    const { readFile } = await import("node:fs/promises");
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return {};
  }
}
async function saveCache(path, cache) {
  if (!path) return;
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path, `${JSON.stringify(cache, null, 2)}
`);
}
var WebResearcher = class {
  constructor(options) {
    this.options = options;
    this.id = `web:${options.provider.id}`;
  }
  options;
  id;
  cache = {};
  cacheLoaded = false;
  dirty = false;
  async ensureCache() {
    if (this.cacheLoaded) return;
    this.cache = await loadCache(this.options.cachePath);
    this.cacheLoaded = true;
  }
  recordRequest() {
    if (this.options.stats) this.options.stats.requests += 1;
  }
  recordCacheHit() {
    if (this.options.stats) this.options.stats.cacheHits += 1;
  }
  async research(claim, topic, context) {
    await this.ensureCache();
    const key = claim.normalized;
    if (key in this.cache) {
      this.recordCacheHit();
      return this.cache[key] ?? [];
    }
    this.recordRequest();
    const maxFacts = this.options.maxFacts ?? 5;
    const query = buildIntentQuery(claim, topic, context);
    let facts = [];
    if (query === null || !query.trim()) {
      this.cache[key] = [];
      this.dirty = true;
      await saveCache(this.options.cachePath, this.cache);
      return [];
    }
    try {
      const primaryEntity = primaryResearchEntity(claim.text);
      const fetchImpl = this.options.provider instanceof WikipediaSearchProvider ? this.options.provider.fetchImpl : fetch;
      let hits = [];
      if (this.options.provider.id === "wikipedia" && primaryEntity) {
        const resolved = await resolveWikipediaTitle(primaryEntity, claim.text, fetchImpl);
        if (resolved) {
          const direct = await wikipediaHitFromTitle(resolved, fetchImpl, primaryEntity);
          if (direct) hits.push(direct);
        }
      }
      const searchLimit = this.options.provider.id === "wikipedia" ? Math.max((maxFacts ?? 5) * 4, 8) : (maxFacts ?? 5) * 2;
      const searched = await this.options.provider.search(query, searchLimit);
      hits = mergeSearchHits(hits, searched);
      if (hits.length === 0 && primaryEntity) {
        hits = mergeSearchHits(
          hits,
          await this.options.provider.search(`"${primaryEntity}"`, searchLimit)
        );
      }
      let candidateHits = filterRelevantHits(hits, claim.text, context?.discourse);
      if (candidateHits.length === 0 && primaryEntity && this.options.provider.id === "wikipedia") {
        hits = mergeSearchHits(
          hits,
          await this.options.provider.search(`"${primaryEntity}"`, searchLimit)
        );
        candidateHits = filterRelevantHits(hits, claim.text, context?.discourse);
      }
      if (this.options.provider.id === "wikipedia" && candidateHits.length > 0) {
        candidateHits = await enrichHitsWithExtracts(
          candidateHits.slice(0, Math.min(4, candidateHits.length)),
          fetchImpl,
          primaryEntity,
          claim.text
        );
      }
      let relevant = pickBestCitableHit(candidateHits, claim.text);
      const factCap = this.options.provider.id === "wikipedia" ? Math.min(maxFacts, 1) : maxFacts;
      if (primaryEntity && relevant.length > 0) {
        const top = relevant[0];
        const articleScore = scoreArticleForClaim(
          top.title ?? "",
          top.content ?? "",
          claim.text,
          primaryEntity
        );
        if (articleScore < MIN_ARTICLE_MATCH_SCORE) {
          relevant = [];
        }
      }
      facts = hitsToFacts(relevant, factCap).filter(isCitedFact);
      if (this.options.provider.id === "wikipedia" && primaryEntity) {
        facts = facts.filter((fact) => {
          const title = fact.sourceTitle ?? "";
          const articleScore = scoreArticleForClaim(title, fact.text, claim.text, primaryEntity);
          return sentenceSupportedByClaim(fact.text, claim.text, articleScore);
        });
      }
    } catch {
      facts = [];
    }
    this.cache[key] = facts;
    this.dirty = true;
    await saveCache(this.options.cachePath, this.cache);
    return facts;
  }
  async flushCache() {
    if (this.dirty && this.options.cachePath) {
      await saveCache(this.options.cachePath, this.cache);
    }
  }
};

// harness/pipeline.ts
function summarizeLatency(samples) {
  return Object.fromEntries(
    Object.entries(samples).map(([stage, values]) => [
      stage,
      {
        count: values.length,
        totalMs: Number(values.reduce((sum, value) => sum + value, 0).toFixed(3)),
        averageMs: Number(
          (values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3)
        ),
        maxMs: Number(Math.max(...values).toFixed(3))
      }
    ])
  );
}
function createPipelineSession(config) {
  const started = globalThis.performance.now();
  const timeline = [];
  const topics = [];
  const pages = /* @__PURE__ */ new Map();
  const claimIndex = new ClaimIndex();
  const topicByMergedClaim = /* @__PURE__ */ new Map();
  const latencySamples = {
    transcriber: [],
    claimExtractor: [],
    topicGrouper: [],
    researcher: [],
    pageBuilder: []
  };
  const claimToPageSeconds = [];
  const claimsSeen = [];
  let pagesCreated = 0;
  let pagesUpdated = 0;
  let duplicatesMerged = 0;
  let factsProposed = 0;
  let factsDroppedForNoSource = 0;
  let researchSkippedEmptyQuery = 0;
  const discourseBuffer = new SessionDiscourseBuffer();
  const record = (mediaMs, stage, type, detail, refId, latencyMs, claim) => {
    timeline.push({
      atMs: Number((globalThis.performance.now() - started).toFixed(3)),
      mediaMs,
      stage,
      type,
      detail,
      refId,
      latencyMs,
      ...claim?.speaker ? { speaker: claim.speaker } : {},
      ...claim ? { claim: claim.text } : {}
    });
  };
  const timed = async (stage, work) => {
    const before = globalThis.performance.now();
    const result = await work();
    latencySamples[stage].push(globalThis.performance.now() - before);
    return result;
  };
  const processClaim = async (claim) => {
    const claimReceived = globalThis.performance.now();
    claimsSeen.push(claim);
    const { merged, isRepeat } = claimIndex.add({
      claimId: claim.id,
      startMs: claim.startMs,
      endMs: claim.endMs,
      text: claim.text,
      ...claim.speaker ? { speaker: claim.speaker } : {}
    });
    if (isRepeat) duplicatesMerged += 1;
    if (claim.checkable === false) {
      record(
        claim.endMs,
        "claimExtractor",
        isRepeat ? "repeat-not-checkable" : "claim-not-checkable",
        claim.type ?? "not checkable",
        merged.id,
        void 0,
        claim
      );
      return;
    }
    const priorTopicId = topicByMergedClaim.get(merged.id);
    const priorTopic = priorTopicId ? topics.find((candidate) => candidate.id === priorTopicId) : void 0;
    const researchContext = {
      discourse: discourseBuffer.snapshot(claim.endMs)
    };
    const topic = priorTopic ?? await timed("topicGrouper", () => config.grouper.group(claim, topics, researchContext));
    if (priorTopic) priorTopic.claimIds.push(claim.id);
    topicByMergedClaim.set(merged.id, topic.id);
    record(claim.endMs, "topicGrouper", "topic-grouped", topic.title, topic.id, void 0, claim);
    const existingPage = pages.get(topic.id);
    let facts = [];
    if (priorTopic) {
      record(
        claim.endMs,
        "dedupe",
        "duplicate-merged",
        claim.text,
        existingPage?.id,
        void 0,
        claim
      );
    } else {
      const proposedFacts = await timed(
        "researcher",
        () => config.researcher.research(claim, topic, researchContext)
      );
      factsProposed += proposedFacts.length;
      facts = proposedFacts.filter(isCitedFact);
      factsDroppedForNoSource += proposedFacts.length - facts.length;
    }
    const skipPageWithoutCitations = config.researchHandle.id.startsWith("web:") || config.researchHandle.id === "hybrid-live";
    if (!existingPage && facts.length === 0 && skipPageWithoutCitations) {
      const query = buildIntentQuery(claim, topic, researchContext);
      if (query === null) {
        researchSkippedEmptyQuery += 1;
        record(
          claim.endMs,
          "researcher",
          "research-skipped-empty-query",
          "No searchable terms after intent rewrite",
          topic.id,
          void 0,
          claim
        );
      } else {
        record(
          claim.endMs,
          "researcher",
          "research-no-relevant-hit",
          "No on-topic Wikipedia match",
          topic.id,
          void 0,
          claim
        );
      }
      return;
    }
    const built = await timed(
      "pageBuilder",
      () => config.pageBuilder.build({ claim, topic, facts, existingPage })
    );
    pages.set(topic.id, built.page);
    const action = existingPage ? "updated" : "created";
    if (existingPage) pagesUpdated += 1;
    else pagesCreated += 1;
    const seconds = (globalThis.performance.now() - claimReceived) / 1e3;
    claimToPageSeconds.push({
      claimId: claim.id,
      pageId: built.page.id,
      action,
      seconds: Number(seconds.toFixed(6)),
      ...claim.speaker ? { speaker: claim.speaker } : {}
    });
    record(
      claim.endMs,
      "pageBuilder",
      `page-${action}`,
      `${action === "created" ? "Created" : "Updated"} ${built.page.title}`,
      built.page.id,
      seconds * 1e3,
      claim
    );
  };
  const processSegments = async (segments, mediaTimeMs) => {
    const claims = await timed(
      "claimExtractor",
      () => config.extractor.extract(segments, { mediaTimeMs })
    );
    for (const claim of claims) {
      discourseBuffer.push(claim.text, claim.endMs);
      await processClaim(claim);
    }
  };
  const flushExtractor = async (mediaTimeMs) => {
    const remaining = await timed(
      "claimExtractor",
      () => config.extractor.flush({ mediaTimeMs })
    );
    for (const claim of remaining) await processClaim(claim);
  };
  const snapshot = () => ({
    timeline: timeline.map((event) => ({ ...event })),
    pages: [...pages.values()].map((page) => ({
      ...page,
      claimIds: [...page.claimIds],
      claims: page.claims.map((claim) => ({ ...claim })),
      facts: page.facts.map((fact) => ({ ...fact }))
    })),
    pagesCreated,
    pagesUpdated,
    factsProposed,
    researchRequests: config.researchHandle.stats().requests,
    researchCacheHits: config.researchHandle.stats().cacheHits
  });
  const finalize = async (transcriberStatus, skipReason) => {
    for (const [stage, values] of Object.entries(latencySamples)) {
      if (values.length === 0) delete latencySamples[stage];
    }
    const claimById = new Map(claimsSeen.map((claim) => [claim.id, claim]));
    const pageList = [...pages.values()];
    const factsOnPages = pageList.flatMap((page) => page.facts);
    const factsOnPagesCited = factsOnPages.filter(isCitedFact).length;
    const researchStats = config.researchHandle.stats();
    const researchAvailability = await config.researchHandle.status();
    const scorecard = {
      runId: config.runId,
      ingestionMode: config.ingestionMode,
      transcriber: config.transcriberId,
      transcriberStatus,
      researcher: config.researchHandle.id,
      researcherStatus: researchAvailability.status,
      researchRequests: researchStats.requests,
      researchCacheHits: researchStats.cacheHits,
      claimsResearched: researchStats.claimsResearched,
      claimsSkippedNonCheckable: researchStats.claimsSkippedNonCheckable,
      researchSkippedEmptyQuery,
      speed: config.speed,
      chunkMs: config.chunkMs,
      durationMs: config.durationMs,
      pagesCreated,
      pagesUpdated,
      duplicatesMerged,
      factsProposed,
      factsDroppedForNoSource,
      factsOnPagesCitedPercent: factsOnPages.length ? factsOnPagesCited / factsOnPages.length * 100 : 100,
      latencyByStageMs: summarizeLatency(latencySamples),
      claimToPageSeconds,
      claimStats: {
        ...config.extractor.stats?.() ?? {},
        claimsExtracted: claimsSeen.length,
        uniqueClaims: claimIndex.merged.length,
        repeatsMerged: claimsSeen.length - claimIndex.merged.length,
        checkableUnique: claimIndex.merged.filter(
          (merged) => claimById.get(merged.id)?.checkable !== false
        ).length,
        uniqueByType: claimIndex.merged.reduce((counts, merged) => {
          const type = claimById.get(merged.id)?.type ?? "untyped";
          counts[type] = (counts[type] ?? 0) + 1;
          return counts;
        }, {})
      },
      claimsBySpeaker: Object.fromEntries(
        [...new Set(claimsSeen.map((claim) => claim.speaker ?? "unknown"))].map(
          (speaker) => [
            speaker,
            claimsSeen.filter((claim) => (claim.speaker ?? "unknown") === speaker).length
          ]
        )
      ),
      ...skipReason ? { skipReason } : {}
    };
    await config.researchHandle.flush?.();
    if (config.persist === false) {
      return {
        runDir: config.runDir,
        deckPath: "",
        timelinePath: "",
        scorecardPath: "",
        claimsPath: "",
        scorecard,
        timeline,
        pages: pageList
      };
    }
    const { writeFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const deckPath = join(config.runDir, "deck.html");
    const timelinePath = join(config.runDir, "timeline.json");
    const scorecardPath = join(config.runDir, "scorecard.json");
    const claimsPath = join(config.runDir, "claims.json");
    const claimsOut = claimIndex.merged.map((merged) => {
      const first = claimById.get(merged.id);
      return {
        id: merged.id,
        type: first.type ?? null,
        checkable: first.checkable ?? true,
        speaker: first.speaker ?? null,
        ...first.speakerConfidence !== void 0 ? { speakerConfidence: first.speakerConfidence } : {},
        startMs: first.startMs,
        endMs: first.endMs,
        text: first.text,
        topicId: topicByMergedClaim.get(merged.id) ?? null,
        occurrences: merged.occurrences
      };
    });
    await Promise.all([
      writeFile(claimsPath, `${JSON.stringify(claimsOut, null, 2)}
`),
      writeFile(deckPath, config.pageBuilder.render(pageList, timeline)),
      writeFile(timelinePath, `${JSON.stringify(timeline, null, 2)}
`),
      writeFile(scorecardPath, `${JSON.stringify(scorecard, null, 2)}
`)
    ]);
    return {
      runDir: config.runDir,
      deckPath,
      timelinePath,
      scorecardPath,
      claimsPath,
      scorecard,
      timeline,
      pages: pageList
    };
  };
  return {
    ...config,
    started,
    record,
    timed,
    processClaim,
    processSegments,
    flushExtractor,
    snapshot,
    finalize
  };
}

// pipeline/api/hybrid-researcher.ts
function apiUrl(base, path) {
  const root = base.replace(/\/$/, "");
  return `${root}${path.startsWith("/") ? path : `/${path}`}`;
}
function responseDisablesApi(path, status) {
  return path.endsWith("/api/research") && (status === 404 || status === 405 || status === 501);
}
var HybridLiveResearcher = class {
  constructor(wikipedia, apiBase, fetchImpl, trackRequest) {
    this.wikipedia = wikipedia;
    this.apiBase = apiBase;
    this.fetchImpl = fetchImpl;
    this.trackRequest = trackRequest;
  }
  wikipedia;
  apiBase;
  fetchImpl;
  trackRequest;
  id = "hybrid-live";
  apiResearchUnavailable = false;
  async research(claim, topic, context) {
    const base = this.apiBase?.trim();
    if (base && claim.checkable !== false && !this.apiResearchUnavailable) {
      const url = apiUrl(base, "/api/research");
      try {
        this.trackRequest?.();
        const response = await this.fetchImpl(url, {
          method: "POST",
          credentials: "omit",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            text: claim.text,
            topicTitle: topic.title
          })
        });
        if (responseDisablesApi(url, response.status)) {
          this.apiResearchUnavailable = true;
        } else if (response.ok) {
          const body = await response.json();
          const facts = Array.isArray(body.facts) ? body.facts.filter((f) => f?.sourceUrl) : [];
          if (facts.length > 0) return facts;
        }
      } catch {
      }
    }
    return this.wikipedia.research(claim, topic, context);
  }
};

// pipeline/words.ts
var SENTENCE_END = /[.?!]["'”’)\]]?$/;
var ABBREVIATION = /^(?:Mr|Mrs|Ms|Dr|St|Sr|Jr|Gov|Sen|Rep|Gen|Lt|Col|Prof|Mt|vs|etc|U\.S|D\.C)\.$/i;
function wordsToSegments(words, minWords = 4) {
  const segments = [];
  let current = [];
  const flush = () => {
    if (current.length === 0) return;
    const first = current[0];
    segments.push({
      startMs: first.startMs,
      endMs: current.at(-1).endMs,
      text: current.map((word) => word.text).join(" "),
      ...first.speaker ? { speaker: first.speaker } : {}
    });
    current = [];
  };
  for (const word of words) {
    if (current.length > 0 && current.at(-1).speaker !== word.speaker) flush();
    current.push(word);
    if (SENTENCE_END.test(word.text) && !ABBREVIATION.test(word.text) && current.length >= minWords) {
      flush();
    }
  }
  flush();
  return segments;
}
function deepgramToSegments(response) {
  const words = response.results?.channels?.[0]?.alternatives?.[0]?.words ?? [];
  return wordsToSegments(
    words.map((word) => ({
      text: word.punctuated_word ?? word.word,
      startMs: Math.round(word.start * 1e3),
      endMs: Math.round(word.end * 1e3),
      ...word.speaker !== void 0 ? { speaker: `Speaker ${word.speaker}` } : {}
    }))
  );
}

// pipeline/mic.ts
var DEEPGRAM_LISTEN_URL = "wss://api.deepgram.com/v1/listen";
var PHASE_COPY = {
  idle: "Microphone is idle. Start it when you are ready to speak.",
  "requesting-permission": "Waiting for microphone permission.",
  denied: "The browser blocked the microphone. Allow microphone access for this site in the address bar, then try again.",
  "no-device": "No microphone was found. Connect one and try again.",
  insecure: "The microphone needs a secure page. Open this site over HTTPS, or on localhost.",
  connecting: "Connecting to live speech.",
  live: "Listening. Speak in full sentences.",
  reconnecting: "Connection dropped. Reconnecting.",
  "token-missing": "Live speech is not connected on this site yet. The microphone needs a token server before it can start.",
  "token-error": "The speech token server did not respond. Check the server configuration, then try again.",
  stopped: "Microphone stopped.",
  error: "The microphone could not start. Try again."
};
function micNotice(phase, message) {
  return { phase, message: message ?? PHASE_COPY[phase] };
}
function describeMicFailure(error) {
  const name = error.name ?? "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") return micNotice("denied");
  if (name === "NotFoundError" || name === "DevicesNotFoundError") return micNotice("no-device");
  if (name === "NotReadableError" || name === "TrackStartError") {
    return micNotice("error", "The microphone is busy in another app. Close that app and try again.");
  }
  if (name === "SecurityError") return micNotice("insecure");
  if (name === "OverconstrainedError") {
    return micNotice("error", "This browser could not open a single-channel microphone. Try another browser.");
  }
  return micNotice("error");
}
function isSafeTokenUrl(tokenUrl) {
  const value = tokenUrl.trim();
  if (!value || value.length > 500) return false;
  if (/api[_-]?key|access_token|secret|password|bearer/i.test(value)) return false;
  if (value.startsWith("/") && !value.startsWith("//")) return true;
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    if (url.protocol === "https:") return true;
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    return url.protocol === "http:" && local;
  } catch {
    return false;
  }
}
function deepgramBrowserListenUrl(options = {}) {
  const params = new URLSearchParams({
    model: options.model ?? "nova-3",
    language: "en",
    encoding: "linear16",
    sample_rate: String(options.sampleRate ?? 16e3),
    channels: "1",
    interim_results: "true",
    smart_format: "true",
    punctuate: "true",
    diarize: "true",
    vad_events: "true",
    endpointing: "300",
    utterance_end_ms: "1000"
  });
  return `${DEEPGRAM_LISTEN_URL}?${params.toString()}`;
}
function browserListenProtocols(accessToken) {
  const token = accessToken.trim();
  if (!token || token.length > 4096) throw new Error("Speech token is missing");
  if (/[\s,]/.test(token)) throw new Error("Speech token cannot travel in a WebSocket subprotocol");
  return ["bearer", token];
}
function readDeepgramListenEvent(payload) {
  let message;
  try {
    message = typeof payload === "string" ? JSON.parse(payload) : payload;
  } catch {
    return { kind: "ignore" };
  }
  if (!message || typeof message !== "object") return { kind: "ignore" };
  if (message.type === "UtteranceEnd") return { kind: "utterance_end" };
  if (message.type === "SpeechStarted") return { kind: "speech_started" };
  if (message.type !== "Results") return { kind: "ignore" };
  const alternative = message.channel?.alternatives?.[0];
  const text = (alternative?.transcript ?? "").trim();
  if (!text) return { kind: "ignore" };
  if (!message.is_final) return { kind: "partial", text };
  const wrapped = {
    results: { channels: [{ alternatives: [alternative ?? {}] }] }
  };
  let segments = deepgramToSegments(wrapped);
  if (segments.length === 0) {
    const startMs = Math.round(Number(message.start ?? 0) * 1e3);
    const endMs = startMs + Math.round(Number(message.duration ?? 0) * 1e3);
    segments = [{ startMs, endMs: endMs || startMs, text }];
  }
  return { kind: "final", text, segments };
}
function downsampleBox(samples, fromRate, toRate = 16e3) {
  if (fromRate <= 0 || toRate <= 0) throw new Error("Sample rates must be positive");
  if (fromRate === toRate) return Float32Array.from(samples);
  const ratio = fromRate / toRate;
  const out = new Float32Array(Math.floor(samples.length / ratio));
  let bucket = 0;
  let count = 0;
  let index = 0;
  for (let i = 0; i < samples.length; i += 1) {
    bucket += samples[i] ?? 0;
    count += 1;
    if (count >= ratio) {
      if (index < out.length) out[index] = bucket / count;
      index += 1;
      bucket = 0;
      count = 0;
    }
  }
  return out.subarray(0, index);
}
function floatToInt16(sample) {
  const clamped = Math.max(-1, Math.min(1, sample));
  return clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
}
function bindFetch(fetchLike = globalThis.fetch.bind(globalThis)) {
  return (input, init) => fetchLike(input, init);
}

// web/mic/browser.ts
function createMicrophonePipeline(fetchImpl = bindFetch(), options = {}) {
  const stats = {
    requests: 0,
    cacheHits: 0,
    claimsResearched: 0,
    claimsSkippedNonCheckable: 0
  };
  const wikipedia = new WebResearcher({
    provider: new WikipediaSearchProvider(fetchImpl),
    maxFacts: 1,
    stats
  });
  const researcher = new HybridLiveResearcher(
    wikipedia,
    options.researchApiBase,
    fetchImpl,
    () => {
      stats.requests += 1;
    }
  );
  const session = createPipelineSession({
    runId: "microphone",
    runDir: "memory",
    speed: 1,
    chunkMs: 0,
    durationMs: 0,
    ingestionMode: "live",
    transcriberId: "deepgram-browser",
    persist: false,
    researchHandle: {
      id: researcher.id,
      researcher,
      async status() {
        return { status: "ok" };
      },
      stats: () => stats,
      flush: async () => {
        await wikipedia.flushCache();
      }
    },
    extractor: new HeuristicClaimExtractor(),
    grouper: new HeuristicTopicGrouper(),
    researcher,
    pageBuilder: new HtmlPageBuilder()
  });
  return { session, stats, researcherId: "hybrid-live" };
}
export {
  bindFetch,
  browserListenProtocols,
  createMicrophonePipeline,
  deepgramBrowserListenUrl,
  describeMicFailure,
  downsampleBox,
  floatToInt16,
  isSafeTokenUrl,
  micNotice,
  readDeepgramListenEvent
};
