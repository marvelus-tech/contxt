/**
 * Browser enrichment: hero image + datapoints for live Record slides.
 * Logic mirrors pipeline/topic-media.ts and pipeline/datapoints.ts.
 */

import { factMatchesPage } from "./slide-layouts.js";

const YEAR_RE = /\b(1\d{3}|20\d{2})\b/;
const MONTH_RE =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const DATE_RE = new RegExp(
  `\\b(?:\\d{1,2}\\s+(?:${MONTH_RE})|(?:${MONTH_RE})\\s+\\d{1,2})\\b`,
  "i",
);

const UNITS_SCALE = {
  thousand: 1e3,
  million: 1e6,
  billion: 1e9,
  trillion: 1e12,
};

const SKIP_FILE_RE =
  /(?:^|[:\s_/-])(?:icon|logo|wordmark|chart|diagram|graph|plot|schematic|financial[_ -]?history|flag_of|signature|autograph|seal|seal_of|coat_of_arms|insignia|bookplate|commons-logo|wiktionary|wikidata|edit-|question_book|ambox|symbol_|padlock|folder|nuvola|crystal_|gnome-|oojs|semi-protection|red_pog|blue_pog|increase|decrease|steady|portal-|scan|manuscript|document|map|maps|location_map|locator_map|relief_map|globe|landing[_-]?sites?|site[_-]?selection|photo[_-]?map)(?:$|[\s_./-])/i;

export function imageIdentity(url) {
  try {
    const parsed = new URL(url);
    let path = decodeURIComponent(parsed.pathname);
    path = path.replace(/\/thumb\//i, "/").replace(/\/\d+px-[^/]+$/i, "");
    return path.toLowerCase();
  } catch {
    return String(url ?? "").toLowerCase();
  }
}

export function isMapImage(image) {
  const hay = `${image?.alt ?? ""} ${image?.url ?? ""} ${image?.sourceTitle ?? ""}`;
  return /(?:^|[\s_/-])(?:map|maps|location[_-]?map|locator[_-]?map|globe|landing[_-]?sites?|site[_-]?selection|photo[_-]?map)(?:$|[\s_./-])/i.test(hay);
}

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

export function isBoilerplateContextFact(text) {
  return /this claim was spoken|source recording is public domain|presidential debate in st\.?\s*louis/i.test(
    String(text ?? ""),
  );
}

function dateDayNumbers(text) {
  const days = new Set();
  for (const match of String(text).matchAll(new RegExp(`\\b(\\d{1,2})\\s+(?:${MONTH_RE})\\b`, "gi"))) {
    days.add(match[1]);
  }
  for (const match of String(text).matchAll(new RegExp(`\\b(?:${MONTH_RE})\\s+(\\d{1,2})\\b`, "gi"))) {
    days.add(match[1]);
  }
  return days;
}

function readableScale(text) {
  const match = String(text).match(/(\$)?\s*(\d+(?:\.\d+)?)\s+(thousand|million|billion|trillion)\b/i);
  if (!match) return null;
  const money = Boolean(match[1]) || /\$|\bdollars?\b|\bdebt\b/i.test(text);
  const unit = match[3].toLowerCase();
  return {
    value: money ? `$${match[2]} ${unit}` : match[2],
    unit: money ? undefined : unit,
    raw: match[0].trim(),
  };
}

function heroValueMatch(text) {
  const scaled = readableScale(text);
  if (scaled) return scaled;
  const digitized = digitizeNumbers(text);
  const pct = digitized.match(/(\d+(?:\.\d+)?)\s*(?:percent|%)/i);
  if (pct) return { value: pct[1], unit: "%", raw: pct[0] };
  const money = digitized.match(/(\d[\d,]*(?:\.\d+)?)\s+dollars\b/i);
  if (money) {
    const n = Number(money[1].replace(/,/g, ""));
    if (n >= 1e6) return { value: compactMoney(n), raw: money[0] };
    return { value: `$${money[1].replace(/,/g, "")}`, raw: money[0] };
  }
  const scale = digitized.match(/\b(\d+(?:\.\d+)?)\s+(thousand|million|billion|trillion)\b/i);
  if (scale) return { value: scale[1], unit: scale[2].toLowerCase(), raw: scale[0] };
  const days = dateDayNumbers(text);
  for (const match of digitized.matchAll(/\b(\d{2,}(?:\.\d+)?)\b/g)) {
    const value = match[1];
    if (YEAR_RE.test(value) || days.has(value)) continue;
    if (DATE_RE.test(text) && Number(value) <= 31) continue;
    const n = Number(value);
    if (Number.isFinite(n) && n >= 1e6) return { value: compactMoney(n), raw: match[0] };
    return { value, raw: match[0] };
  }
  return null;
}

function compactMoney(n) {
  if (n >= 1e12) return `$${trimScale(n / 1e12)} trillion`;
  if (n >= 1e9) return `$${trimScale(n / 1e9)} billion`;
  if (n >= 1e6) return `$${trimScale(n / 1e6)} million`;
  return `$${n}`;
}

function trimScale(n) {
  const text = n.toFixed(2);
  return text.endsWith(".00") ? String(Math.round(n)) : text.replace(/0$/, "");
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

function figureFitsPage(page, match, factText) {
  const claims = [
    page?.currentClaim,
    page?.title,
    ...(page?.claims ?? []).map((claim) => claim?.text),
  ]
    .filter(Boolean)
    .join(" ");
  // Pages built only from facts, such as unit fixtures, keep the extracted figure.
  if (!claims.trim()) return true;
  const hay = claims.toLowerCase();
  const digits = String(match.value ?? "").replace(/[^\d.]/g, "");
  if (digits && hay.includes(digits)) return true;
  const raw = String(match.raw ?? "").toLowerCase();
  if (raw && hay.includes(raw)) return true;
  const words = String(factText ?? "")
    .toLowerCase()
    .match(/[a-z]{5,}/g) ?? [];
  const skip = new Set(["about", "during", "united", "states", "percent", "their", "there", "which", "where"]);
  return words.some((word) => !skip.has(word) && hay.includes(word));
}

function numberInTitle(value, titles) {
  const raw = String(value ?? "").trim();
  // Scale phrases such as "$4 trillion" stay visible even when the slide title repeats them.
  if (/\$|\b(?:thousand|million|billion|trillion)\b/i.test(raw)) return false;
  const digits = raw.replace(/[^\d]/g, "");
  if (!digits) return false;
  for (const title of titles) {
    const hay = String(title).toLowerCase();
    if (new RegExp(`\\b${digits}\\b`).test(hay)) return true;
    if (hay.includes(raw.toLowerCase())) return true;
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
    if (isBoilerplateContextFact(text)) return;
    if (!hasStatistic(text) && !/%|\$|million|billion|trillion/i.test(text)) return;
    const match = heroValueMatch(text);
    if (!match) return;
    if (YEAR_RE.test(match.value) && match.unit == null) return;
    const wikiTitle = wikipediaTitleFromUrl(fact.sourceUrl);
    if (wikiTitle) skipTitles.push(wikiTitle);
    if (numberInTitle(match.value, skipTitles)) return;
    if (!figureFitsPage(page, match, text)) return;
    candidates.push({
      value: match.value,
      unit: match.unit,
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function transientStatus(status) {
  return status === 429 || status === 408 || status >= 500;
}

async function wikiJson(url, signal, attempts = 3) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const res = await fetch(url, { signal });
      if (res.ok) return res.json();
      const error = new Error(`Wikipedia request failed: HTTP ${res.status}`);
      error.status = res.status;
      error.transient = transientStatus(res.status);
      if (!error.transient || attempt === attempts - 1) throw error;
      const retryAfter = Number(res.headers.get("retry-after"));
      const wait = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 8000)
        : Math.min(600 * 2 ** attempt, 4000);
      await sleep(wait);
      lastError = error;
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      if (err?.transient === false) throw err;
      lastError = err;
      if (attempt === attempts - 1) throw err;
      await sleep(Math.min(600 * 2 ** attempt, 4000));
    }
  }
  throw lastError ?? new Error("Wikipedia request failed");
}

const MAX_WIKI_CONCURRENCY = 3;
let activeWiki = 0;
const wikiQueue = [];

function withWikiSlot(task) {
  return new Promise((resolve, reject) => {
    const run = () => {
      activeWiki += 1;
      Promise.resolve()
        .then(task)
        .then(resolve, reject)
        .finally(() => {
          activeWiki -= 1;
          const next = wikiQueue.shift();
          if (next) next();
        });
    };
    if (activeWiki < MAX_WIKI_CONCURRENCY) run();
    else wikiQueue.push(run);
  });
}

const leadImageCache = new Map();
const extraImageCache = new Map();

export function shouldSkipWikiFile(title) {
  const name = String(title ?? "");
  if (/\.(svg|ogv|oga|ogg|ogx|webm|mp3|wav|flac|mid|midi|pdf|djvu|tif|tiff)$/i.test(name)) {
    return true;
  }
  return SKIP_FILE_RE.test(name);
}

function readableAlt(fileTitle, caption, fallback) {
  const fromCaption = String(caption ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (fromCaption) return fromCaption;
  const cleaned = String(fileTitle ?? "")
    .replace(/^File:/i, "")
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || fallback || "Topic image";
}

function mediaUrl(item) {
  const srcset = Array.isArray(item?.srcset) ? item.srcset : [];
  const preferred = srcset.find((row) => String(row?.scale) === "2x") ?? srcset[0];
  const raw = String(preferred?.src ?? item?.src ?? "").trim();
  if (!raw) return "";
  return raw.startsWith("//") ? `https:${raw}` : raw;
}

async function fetchWikiThumb(title, signal) {
  const key = String(title).trim().toLowerCase();
  if (leadImageCache.has(key)) return leadImageCache.get(key);
  const body = await withWikiSlot(() =>
    wikiJson(
      wikiApi({
        action: "query",
        prop: "pageimages",
        piprop: "thumbnail",
        pithumbsize: "640",
        redirects: "1",
        titles: title,
      }),
      signal,
    ),
  );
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

async function fetchWikiLeadThumbs(titles, signal) {
  const missing = titles.filter((title) => !leadImageCache.has(String(title).trim().toLowerCase()));
  if (missing.length) {
    const body = await withWikiSlot(() =>
      wikiJson(
        wikiApi({
          action: "query",
          prop: "pageimages",
          piprop: "thumbnail",
          pithumbsize: "640",
          redirects: "1",
          titles: missing.join("|"),
        }),
        signal,
      ),
    );
    const pagesByTitle = new Map();
    for (const page of Object.values(body.query?.pages ?? {})) {
      const thumb = page?.thumbnail;
      const payload = thumb?.source
        ? {
            heroImageUrl: thumb.source,
            heroImageAlt: page?.title ?? "",
            heroImageCredit: `Wikipedia: ${page?.title ?? ""}`,
            thumbWidth: thumb.width,
            thumbHeight: thumb.height,
          }
        : null;
      if (page?.title) {
        const key = String(page.title).trim().toLowerCase();
        leadImageCache.set(key, payload);
        pagesByTitle.set(key, payload);
      }
    }
    const aliases = [...(body.query?.normalized ?? []), ...(body.query?.redirects ?? [])];
    for (const title of missing) {
      const key = String(title).trim().toLowerCase();
      if (leadImageCache.has(key)) continue;
      let resolved = key;
      for (const alias of aliases) {
        if (String(alias?.from ?? "").trim().toLowerCase() === resolved) {
          resolved = String(alias?.to ?? "").trim().toLowerCase();
        }
      }
      leadImageCache.set(key, pagesByTitle.get(resolved) ?? leadImageCache.get(resolved) ?? null);
    }
  }
  return titles.map((title) => leadImageCache.get(String(title).trim().toLowerCase()) ?? null);
}

/** Wikipedia titles that belong to this topic. Mismatched citations are skipped. */
export function wikiTitlesForPage(page) {
  const titles = [];
  const pageTitle = String(page?.title ?? "").trim();
  for (const fact of page?.facts ?? []) {
    if (!factMatchesPage(page, pageTitle, fact)) continue;
    const title = wikipediaTitleFromUrl(fact?.sourceUrl);
    if (title && !titles.includes(title)) titles.push(title);
  }
  if (!titles.length && pageTitle) titles.push(pageTitle);
  return titles;
}

export async function resolveTopicHeroImage(page, { signal } = {}) {
  for (const title of wikiTitlesForPage(page)) {
    const image = await fetchWikiThumb(title, signal);
    if (image?.heroImageUrl) return image;
  }
  return null;
}

async function fetchWikiExtraImages(title, signal, limit = 8) {
  const key = String(title).trim().toLowerCase();
  if (extraImageCache.has(key)) return extraImageCache.get(key);
  const encoded = encodeURIComponent(String(title).trim().replace(/ /g, "_"));
  const body = await withWikiSlot(() =>
    wikiJson(`https://en.wikipedia.org/api/rest_v1/page/media-list/${encoded}`, signal),
  );
  const items = Array.isArray(body?.items) ? body.items : [];
  const ordered = [
    ...items.filter((item) => item?.leadImage),
    ...items.filter((item) => !item?.leadImage),
  ];
  const images = [];
  const seen = new Set();
  for (const item of ordered) {
    if (item?.type && item.type !== "image") continue;
    const fileTitle = String(item?.title ?? "");
    if (!fileTitle || shouldSkipWikiFile(fileTitle)) continue;
    const url = mediaUrl(item);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    images.push({
      url,
      alt: readableAlt(fileTitle, item?.caption?.text, title),
      credit: `Wikipedia: ${title}`,
      width: 0,
      height: 0,
      sourceTitle: title,
    });
    if (images.length >= limit) break;
  }
  await fillImageSizes(images, signal);
  extraImageCache.set(key, images);
  return images;
}

function fileTitleFromUrl(url) {
  try {
    const path = decodeURIComponent(new URL(url).pathname);
    const file = path.split("/").pop() ?? "";
    return file.replace(/^\d+px-/, "");
  } catch {
    return "";
  }
}

async function fillImageSizes(images, signal) {
  const missing = images.filter((image) => !image.width || !image.height);
  if (!missing.length) return;
  const titles = missing
    .map((image) => fileTitleFromUrl(image.url))
    .filter(Boolean)
    .map((name) => `File:${name}`);
  if (!titles.length) return;
  try {
    const body = await withWikiSlot(() =>
      wikiJson(
        wikiApi({
          action: "query",
          prop: "imageinfo",
          iiprop: "size",
          titles: titles.slice(0, 12).join("|"),
        }),
        signal,
      ),
    );
    const sizes = new Map();
    for (const page of Object.values(body.query?.pages ?? {})) {
      const info = page?.imageinfo?.[0];
      const name = String(page?.title ?? "").replace(/^File:/i, "").replace(/ /g, "_").toLowerCase();
      if (info?.width && info?.height && name) sizes.set(name, info);
    }
    for (const image of missing) {
      const name = fileTitleFromUrl(image.url).replace(/ /g, "_").toLowerCase();
      const info = sizes.get(name);
      if (!info) continue;
      image.width = info.width;
      image.height = info.height;
    }
  } catch {
    /* natural size is measured again when the image loads */
  }
}

export async function resolveTopicImages(page, { signal } = {}) {
  const titles = wikiTitlesForPage(page);
  const images = [];
  const seen = new Set();
  const push = (image) => {
    const key = imageIdentity(image.url);
    if (!image?.url || seen.has(key) || isMapImage(image) || shouldSkipWikiFile(image.url) || shouldSkipWikiFile(image.alt)) return;
    seen.add(key);
    images.push(image);
  };
  if (titles.length) {
    const leads = await fetchWikiLeadThumbs(titles, signal);
    leads.forEach((image, index) => {
      if (!image?.heroImageUrl) return;
      push({
        url: image.heroImageUrl,
        alt: image.heroImageAlt,
        credit: image.heroImageCredit,
        width: image.thumbWidth,
        height: image.thumbHeight,
        sourceTitle: titles[index],
      });
    });
  }
  if (titles[0]) {
    const extras = await fetchWikiExtraImages(titles[0], signal, 8);
    for (const extra of extras) {
      push(extra);
      if (images.length >= 8) break;
    }
  }
  return images;
}

const inflight = new Map();

export async function enrichPagePresentation(page, options = {}) {
  const datapoints = extractDatapointsForPage(page);
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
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
      lastError = err;
      if (attempt < 2) await sleep(Math.min(700 * 2 ** attempt, 4000));
    }
  }
  return {
    datapoints,
    imageStatus: lastError?.transient || lastError?.status === 429 ? "retry" : "miss",
  };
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
