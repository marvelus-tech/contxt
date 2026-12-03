/**
 * Browser enrichment: hero image + datapoints for live Record slides.
 * Logic mirrors pipeline/topic-media.ts and pipeline/datapoints.ts.
 */

const YEAR_RE = /\b(1\d{3}|20\d{2})\b/;

const UNITS_SCALE = {
  thousand: 1e3,
  million: 1e6,
  billion: 1e9,
  trillion: 1e12,
};

function digitizeNumbers(text) {
  let out = String(text)
    .replace(
      /\$?(\d+(?:\.\d+)?)\s+(thousand|million|billion|trillion)\b/gi,
      (_m, value, scale) => {
        const n = Number(value) * UNITS_SCALE[scale.toLowerCase()];
        return String(Number.isInteger(n) ? n : Number(n.toFixed(4)));
      },
    )
    .replace(/\$(\d[\d,]*(?:\.\d+)?)/g, (_m, value) => `${value.replace(/,/g, "")} dollars`)
    .replace(/\b(\d{1,3}(?:,\d{3})+)\b/g, (m) => m.replace(/,/g, ""))
    .replace(/(\d)\s*%/g, "$1 percent");
  return out;
}

function hasStatistic(text) {
  const digits = digitizeNumbers(text);
  if (/\b(?:twice|double|triple|percent)\b/i.test(text)) return true;
  for (const match of digits.matchAll(/\b(\d+(?:\.\d+)?)(st|nd|rd|th|s)?\b(\s+\w+)?/g)) {
    const value = Number(match[1]);
    const suffix = match[2];
    const unit = (match[3] ?? "").trim().toLowerCase();
    if (suffix && value !== 1) return true;
    if (value >= 10) return true;
    if (/^(?:percent|dollars?|years?|million|billion|trillion|times)$/.test(unit) && value !== 1) {
      return true;
    }
  }
  return false;
}

function heroValueMatch(text) {
  const digitized = digitizeNumbers(text);
  const pct = digitized.match(/(\d+(?:\.\d+)?)\s*(?:percent|%)/i);
  if (pct) return { value: pct[1], unit: "%", raw: pct[0] };
  const money = digitized.match(/(\d[\d,]*(?:\.\d+)?)\s+dollars\b/i);
  if (money) return { value: money[1].replace(/,/g, ""), unit: "$", raw: money[0] };
  const scale = digitized.match(/\b(\d+(?:\.\d+)?)\s+(thousand|million|billion|trillion)\b/i);
  if (scale) return { value: scale[1], unit: scale[2].toLowerCase(), raw: scale[0] };
  const big = digitized.match(/\b(\d{2,}(?:\.\d+)?)\b/);
  if (big && !YEAR_RE.test(big[0])) return { value: big[1], raw: big[0] };
  return null;
}

function labelForFact(text, raw) {
  const idx = text.toLowerCase().indexOf(raw.toLowerCase());
  let tail = idx >= 0 ? text.slice(idx + raw.length).trim() : text.trim();
  tail = tail.replace(/^[,;:.\-\s]+/, "").trim();
  if (!tail) return "from cited fact";
  if (tail.length > 72) return `${tail.slice(0, 69).trimEnd()}...`;
  return tail;
}

function scoreProminence(text, match, claimType) {
  let score = 0;
  if (hasStatistic(text)) score += 3;
  if (match.unit === "%") score += 5;
  if (match.unit === "$") score += 4;
  if (match.unit && /million|billion|trillion/.test(match.unit)) score += 4;
  const n = Number(String(match.value).replace(/,/g, ""));
  if (Number.isFinite(n) && n >= 1000) score += 2;
  if (claimType === "statistic" && hasStatistic(text)) score += 2;
  return score;
}

function numberInTitle(value, titles) {
  const digits = String(value).replace(/[^\d]/g, "");
  if (!digits) return false;
  for (const title of titles) {
    const hay = String(title).toLowerCase();
    if (new RegExp(`\\b${digits}\\b`).test(hay)) return true;
    if (hay.includes(String(value).toLowerCase())) return true;
  }
  return false;
}

export function extractDatapointsForPage(page) {
  const facts = page?.facts ?? [];
  const claimType = page?.claims?.[0]?.type ?? page?.claimType;
  const skipTitles = [page?.title].filter(Boolean);
  const candidates = [];
  facts.forEach((fact, factIndex) => {
    const text = fact.text ?? "";
    if (!hasStatistic(text) && !/%|\$|million|billion|trillion/i.test(text)) return;
    const match = heroValueMatch(text);
    if (!match) return;
    if (YEAR_RE.test(match.value) && match.unit == null) return;
    const wikiTitle = wikipediaTitleFromUrl(fact.sourceUrl);
    if (wikiTitle) skipTitles.push(wikiTitle);
    if (numberInTitle(match.value, skipTitles)) return;
    candidates.push({
      value: match.unit === "$" ? `$${match.value}` : match.value,
      unit: match.unit === "$" ? undefined : match.unit,
      label: labelForFact(text, match.raw),
      factIndex,
      prominence: scoreProminence(text, match, claimType),
    });
  });
  candidates.sort((a, b) => b.prominence - a.prominence || a.factIndex - b.factIndex);
  return candidates.slice(0, 2);
}

export function wikipediaTitleFromUrl(sourceUrl) {
  if (!sourceUrl) return null;
  try {
    const url = new URL(sourceUrl);
    if (!/\.wikipedia\.org$/i.test(url.hostname)) return null;
    const segment = url.pathname.replace(/^\/wiki\//, "");
    if (!segment) return null;
    return decodeURIComponent(segment.replace(/_/g, " ")).trim() || null;
  } catch {
    return null;
  }
}

function wikiApi(params) {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("format", "json");
  url.searchParams.set("origin", "*");
  return url;
}

function commonsApi(params) {
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("format", "json");
  url.searchParams.set("origin", "*");
  return url;
}

async function fetchWikiThumb(title, signal) {
  const res = await fetch(
    wikiApi({
      action: "query",
      prop: "pageimages",
      piprop: "thumbnail",
      pithumbsize: "640",
      titles: title,
    }),
    { signal },
  );
  if (!res.ok) return null;
  const body = await res.json();
  const page = Object.values(body.query?.pages ?? {})[0];
  const thumb = page?.thumbnail;
  if (!thumb?.source) return null;
  return {
    heroImageUrl: thumb.source,
    heroImageAlt: page?.title ?? title,
    heroImageCredit: `Wikipedia: ${page?.title ?? title}`,
    thumbWidth: thumb.width,
    thumbHeight: thumb.height,
  };
}

async function fetchCommonsThumb(query, signal) {
  const res = await fetch(
    commonsApi({
      action: "query",
      generator: "search",
      gsrsearch: query,
      gsrlimit: "1",
      gsrnamespace: "6",
      prop: "imageinfo",
      iiprop: "url",
      iiurlwidth: "640",
    }),
    { signal },
  );
  if (!res.ok) return null;
  const body = await res.json();
  const page = Object.values(body.query?.pages ?? {})[0];
  const info = page?.imageinfo?.[0];
  if (!info?.thumburl) return null;
  return {
    heroImageUrl: info.thumburl,
    heroImageAlt: page?.title?.replace(/^File:/, "") ?? query,
    heroImageCredit: `Wikimedia Commons: ${page?.title ?? query}`,
    thumbWidth: info.thumbwidth,
    thumbHeight: info.thumbheight,
  };
}

export async function resolveTopicHeroImage(page, { signal, reducedData } = {}) {
  const primaryUrl = page?.facts?.[0]?.sourceUrl;
  const title = wikipediaTitleFromUrl(primaryUrl);
  if (title) {
    const wiki = await fetchWikiThumb(title, signal);
    if (wiki?.heroImageUrl) return wiki;
  }
  if (reducedData) return null;
  const fallback = page?.title?.trim() || title;
  if (!fallback) return null;
  return fetchCommonsThumb(fallback, signal);
}

const inflight = new Map();

export async function enrichPagePresentation(page, options = {}) {
  const datapoints = extractDatapointsForPage(page);
  const reducedData =
    options.reducedData ??
    (typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-data: reduce)")?.matches);
  try {
    const image = await resolveTopicHeroImage(page, { signal: options.signal, reducedData });
    return {
      datapoints,
      imageStatus: image?.heroImageUrl ? "ready" : "miss",
      ...(image ?? {}),
    };
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    return { datapoints, imageStatus: "miss" };
  }
}

export function enqueuePageEnrichment(pageId, task) {
  const prior = inflight.get(pageId);
  if (prior) prior.abort();
  const controller = new AbortController();
  inflight.set(pageId, controller);
  return task(controller.signal).finally(() => {
    if (inflight.get(pageId) === controller) inflight.delete(pageId);
  });
}