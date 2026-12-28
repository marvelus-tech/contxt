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

const leadImageCache = new Map();

async function fetchWikiThumb(title, signal) {
  const key = String(title).trim().toLowerCase();
  if (leadImageCache.has(key)) return leadImageCache.get(key);
  const res = await fetch(
    wikiApi({
      action: "query",
      prop: "pageimages",
      piprop: "thumbnail",
      pithumbsize: "640",
      redirects: "1",
      titles: title,
    }),
    { signal },
  );
  if (!res.ok) {
    leadImageCache.set(key, null);
    return null;
  }
  const body = await res.json();
  const page = Object.values(body.query?.pages ?? {})[0];
  const thumb = page?.thumbnail;
  if (!thumb?.source) {
    leadImageCache.set(key, null);
    return null;
  }
  const payload = {
    heroImageUrl: thumb.source,
    heroImageAlt: page?.title ?? title,
    heroImageCredit: `Wikipedia: ${page?.title ?? title}`,
    thumbWidth: thumb.width,
    thumbHeight: thumb.height,
  };
  leadImageCache.set(key, payload);
  if (page?.title) leadImageCache.set(String(page.title).trim().toLowerCase(), payload);
  return payload;
}

export async function resolveTopicHeroImage(page, { signal } = {}) {
  for (const fact of page?.facts ?? []) {
    const title = wikipediaTitleFromUrl(fact?.sourceUrl);
    if (!title) continue;
    const image = await fetchWikiThumb(title, signal);
    if (image?.heroImageUrl) return image;
  }
  return null;
}

const extraImageCache = new Map();

function skipWikiFile(title) {
  const name = String(title ?? "");
  if (/\.svg$/i.test(name)) return true;
  return /(?:icon|logo|commons-logo|wiktionary|edit-|question_book|ambox|symbol_|padlock|semi-protection|red_pog|blue_pog)/i.test(
    name,
  );
}

async function fetchWikiExtraImages(title, signal, limit = 6) {
  const key = String(title).trim().toLowerCase();
  if (extraImageCache.has(key)) return extraImageCache.get(key);
  const listRes = await fetch(
    wikiApi({
      action: "query",
      prop: "images",
      imlimit: "20",
      redirects: "1",
      titles: title,
    }),
    { signal },
  );
  if (!listRes.ok) {
    extraImageCache.set(key, []);
    return [];
  }
  const listBody = await listRes.json();
  const page = Object.values(listBody.query?.pages ?? {})[0];
  const files = (page?.images ?? [])
    .map((row) => String(row?.title ?? "").trim())
    .filter((name) => name && !skipWikiFile(name))
    .slice(0, 12);
  if (!files.length) {
    extraImageCache.set(key, []);
    return [];
  }
  const infoRes = await fetch(
    wikiApi({
      action: "query",
      prop: "imageinfo",
      iiprop: "url|size|mime",
      iiurlwidth: "800",
      titles: files.join("|"),
    }),
    { signal },
  );
  if (!infoRes.ok) {
    extraImageCache.set(key, []);
    return [];
  }
  const infoBody = await infoRes.json();
  const images = [];
  for (const filePage of Object.values(infoBody.query?.pages ?? {})) {
    const info = filePage?.imageinfo?.[0];
    const url = info?.thumburl || info?.url;
    const mime = String(info?.mime ?? "");
    const width = Number(info?.thumbwidth ?? info?.width ?? 0);
    const height = Number(info?.thumbheight ?? info?.height ?? 0);
    if (!url || mime.includes("svg") || width < 160 || height < 120) continue;
    images.push({
      url,
      alt: String(filePage?.title ?? title).replace(/^File:/, ""),
      credit: `Wikipedia: ${title}`,
      width,
      height,
      sourceTitle: title,
    });
    if (images.length >= limit) break;
  }
  extraImageCache.set(key, images);
  return images;
}

export async function resolveTopicImages(page, { signal } = {}) {
  const titles = [];
  for (const fact of page?.facts ?? []) {
    const title = wikipediaTitleFromUrl(fact?.sourceUrl);
    if (title && !titles.includes(title)) titles.push(title);
  }
  const images = [];
  const seen = new Set();
  for (const title of titles) {
    const image = await fetchWikiThumb(title, signal);
    if (image?.heroImageUrl && !seen.has(image.heroImageUrl)) {
      seen.add(image.heroImageUrl);
      images.push({
        url: image.heroImageUrl,
        alt: image.heroImageAlt,
        credit: image.heroImageCredit,
        width: image.thumbWidth,
        height: image.thumbHeight,
        sourceTitle: title,
      });
    }
  }
  if (images.length < 5 && titles[0]) {
    const extras = await fetchWikiExtraImages(titles[0], signal, 8);
    for (const extra of extras) {
      if (seen.has(extra.url)) continue;
      seen.add(extra.url);
      images.push(extra);
      if (images.length >= 8) break;
    }
  }
  return images;
}

const inflight = new Map();

export async function enrichPagePresentation(page, options = {}) {
  const datapoints = extractDatapointsForPage(page);
  try {
    const images = await resolveTopicImages(page, { signal: options.signal });
    const image = images[0]
      ? {
          heroImageUrl: images[0].url,
          heroImageAlt: images[0].alt,
          heroImageCredit: images[0].credit,
          thumbWidth: images[0].width,
          thumbHeight: images[0].height,
        }
      : null;
    return {
      datapoints,
      images,
      imageStatus: images.length ? "ready" : "miss",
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