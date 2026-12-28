import { digitizeNumbers, hasStatistic } from "./numbers.js";

export interface Datapoint {
  value: string;
  unit?: string;
  label: string;
  factIndex: number;
  prominence: number;
}

const YEAR_RE = /\b(1\d{3}|20\d{2})\b/;
const MONTH_RE =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const DATE_RE = new RegExp(
  `\\b(?:\\d{1,2}\\s+(?:${MONTH_RE})|(?:${MONTH_RE})\\s+\\d{1,2})\\b`,
  "i",
);

export function isBoilerplateContextFact(text: string): boolean {
  return /this claim was spoken|source recording is public domain|presidential debate in st\.?\s*louis/i.test(
    text,
  );
}

function dateDayNumbers(text: string): Set<string> {
  const days = new Set<string>();
  for (const match of text.matchAll(new RegExp(`\\b(\\d{1,2})\\s+(?:${MONTH_RE})\\b`, "gi"))) {
    days.add(match[1]!);
  }
  for (const match of text.matchAll(new RegExp(`\\b(?:${MONTH_RE})\\s+(\\d{1,2})\\b`, "gi"))) {
    days.add(match[1]!);
  }
  return days;
}

function readableScale(text: string): { value: string; unit?: string; raw: string } | null {
  const match = text.match(/(\$)?\s*(\d+(?:\.\d+)?)\s+(thousand|million|billion|trillion)\b/i);
  if (!match) return null;
  const money = Boolean(match[1]) || /\$|\bdollars?\b|\bdebt\b/i.test(text);
  const unit = match[3]!.toLowerCase();
  return {
    value: money ? `$${match[2]} ${unit}` : match[2]!,
    unit: money ? undefined : unit,
    raw: match[0]!.trim(),
  };
}

function heroValueMatch(text: string): { value: string; unit?: string; raw: string } | null {
  const scaled = readableScale(text);
  if (scaled) return scaled;
  const digitized = digitizeNumbers(text);
  const pct = digitized.match(/(\d+(?:\.\d+)?)\s*(?:percent|%)/i);
  if (pct) {
    return { value: pct[1]!, unit: "%", raw: pct[0]! };
  }
  const money = digitized.match(/(\d[\d,]*(?:\.\d+)?)\s+dollars\b/i);
  if (money) {
    const n = Number(money[1]!.replace(/,/g, ""));
    if (n >= 1_000_000) {
      return { value: `$${formatCompact(n)}`, raw: money[0]! };
    }
    return { value: `$${money[1]!.replace(/,/g, "")}`, raw: money[0]! };
  }
  const scale = digitized.match(
    /\b(\d+(?:\.\d+)?)\s+(thousand|million|billion|trillion)\b/i,
  );
  if (scale) {
    return { value: scale[1]!, unit: scale[2]!.toLowerCase(), raw: scale[0]! };
  }
  const rate = digitized.match(
    /\b(\d+(?:\.\d+)?)\s+(?:per\s+year|a\s+year|\/year|times|fold)\b/i,
  );
  if (rate) return { value: rate[1]!, unit: "rate", raw: rate[0]! };
  const days = dateDayNumbers(text);
  for (const match of digitized.matchAll(/\b(\d{2,}(?:\.\d+)?)\b/g)) {
    const value = match[1]!;
    if (YEAR_RE.test(value) || days.has(value)) continue;
    if (DATE_RE.test(text) && Number(value) <= 31) continue;
    const n = Number(value);
    if (Number.isFinite(n) && n >= 1_000_000) {
      const money = /\$|\bdollars?\b|\bdebt\b/i.test(text);
      return { value: money ? `$${formatCompact(n)}` : formatCompact(n), raw: match[0]! };
    }
    return { value, raw: match[0]! };
  }
  return null;
}

function formatCompact(n: number): string {
  if (n >= 1e12) return `${trimTrailingZero(n / 1e12)} trillion`;
  if (n >= 1e9) return `${trimTrailingZero(n / 1e9)} billion`;
  if (n >= 1e6) return `${trimTrailingZero(n / 1e6)} million`;
  return String(n);
}

function trimTrailingZero(x: number): string {
  const s = x.toFixed(2);
  return s.endsWith(".00") ? String(Math.round(x)) : s.replace(/0$/, "");
}

function labelForFact(text: string, raw: string): string {
  const idx = text.toLowerCase().indexOf(raw.toLowerCase());
  let tail = idx >= 0 ? text.slice(idx + raw.length).trim() : text.trim();
  tail = tail.replace(/^[,;:.\-–—\s]+/, "").trim();
  if (!tail) return "from cited fact";
  if (tail.length > 72) return `${tail.slice(0, 69).trimEnd()}...`;
  return tail;
}

function scoreProminence(
  text: string,
  match: { value: string; unit?: string },
  claimType?: string,
): number {
  let score = 0;
  if (hasStatistic(text)) score += 3;
  if (match.unit === "%") score += 5;
  if (match.unit === "$") score += 4;
  if (match.unit && /million|billion|trillion/.test(match.unit)) score += 4;
  if (match.unit === "rate") score += 3;
  const n = Number(match.value.replace(/,/g, ""));
  if (Number.isFinite(n) && n >= 1000) score += 2;
  if (claimType === "statistic" && hasStatistic(text)) score += 2;
  return score;
}

function numberInTitle(value: string, titles: string[]): boolean {
  const raw = value.trim();
  // Scale phrases such as "$4 trillion" stay visible even when the slide title repeats them.
  if (/\$|\b(?:thousand|million|billion|trillion)\b/i.test(raw)) return false;
  const digits = raw.replace(/[^\d]/g, "");
  if (!digits) return false;
  for (const title of titles) {
    const hay = title.toLowerCase();
    const re = new RegExp(`\\b${digits}\\b`);
    if (re.test(hay)) return true;
    if (hay.includes(raw.toLowerCase())) return true;
  }
  return false;
}

export function extractDatapointsFromFacts(
  facts: Array<{ text: string }>,
  options: {
    claimType?: string;
    maxHero?: number;
    skipNumbersInTitles?: string[];
  } = {},
): Datapoint[] {
  const maxHero = options.maxHero ?? 2;
  const candidates: Datapoint[] = [];

  facts.forEach((fact, factIndex) => {
    const text = fact.text ?? "";
    if (isBoilerplateContextFact(text)) return;
    if (!hasStatistic(text) && !/%|\$|million|billion|trillion|per year/i.test(text)) {
      return;
    }
    const match = heroValueMatch(text);
    if (!match) return;
    if (YEAR_RE.test(match.value) && match.unit == null) return;
    if (
      options.skipNumbersInTitles?.length &&
      numberInTitle(match.value, options.skipNumbersInTitles)
    ) {
      return;
    }

    candidates.push({
      value: match.unit === "$" ? `$${match.value}` : match.value,
      unit: match.unit === "$" ? undefined : match.unit,
      label: labelForFact(text, match.raw),
      factIndex,
      prominence: scoreProminence(text, match, options.claimType),
    });
  });

  candidates.sort((a, b) => b.prominence - a.prominence || a.factIndex - b.factIndex);
  return candidates.slice(0, maxHero);
}