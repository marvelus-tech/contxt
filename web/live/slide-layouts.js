/**
 * Predefined context-slide layouts. Chooses a layout from real page content:
 * cited facts, datapoints, and Wikipedia images already attached to the page.
 */

export const FACTS_PER_SLIDE = 3;

const SKIP_IMAGE_RE =
  /(?:^|[:\s_/-])(?:icon|logo|wordmark|chart|diagram|graph|plot|schematic|financial[_ -]?history|flag_of|signature|autograph|seal|seal_of|coat_of_arms|insignia|bookplate|commons-logo|wiktionary|wikidata|edit-|question_book|ambox|symbol_|padlock|folder|nuvola|crystal_|gnome-|oojs|semi-protection|red_pog|blue_pog|increase|decrease|steady|portal-|scan|manuscript|document|map|maps|location_map|locator_map|relief_map|globe|landing[_-]?sites?|site[_-]?selection|photo[_-]?map)(?:$|[\s_./-])/i;

const BOILERPLATE_RE =
  /this claim was spoken|source recording is public domain|presidential debate in st\.?\s*louis/i;

export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function sourceDomain(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    if (host === "wikipedia.org" || host.endsWith(".wikipedia.org")) return "Wikipedia";
    if (host === "wikimedia.org" || host.endsWith(".wikimedia.org")) return "Wikimedia Commons";
    if (host === "wikidata.org" || host.endsWith(".wikidata.org")) return "Wikidata";
    if (host === "fec.gov" || host.endsWith(".fec.gov")) return "Federal Election Commission";
    return host;
  } catch {
    return "Source";
  }
}

function imageUrl(image) {
  return String(image?.url ?? image?.heroImageUrl ?? "").trim();
}

function imageIdentity(url) {
  try {
    const parsed = new URL(url);
    let path = decodeURIComponent(parsed.pathname);
    path = path.replace(/\/thumb\//i, "/").replace(/\/\d+px-[^/]+$/i, "");
    return path.toLowerCase();
  } catch {
    return String(url ?? "").toLowerCase();
  }
}

function isMapImage(image) {
  const hay = `${image?.alt ?? ""} ${image?.url ?? ""} ${image?.sourceTitle ?? ""}`;
  return /(?:^|[\s_/-])(?:map|maps|location[_-]?map|locator[_-]?map|globe|landing[_-]?sites?|site[_-]?selection|photo[_-]?map)(?:$|[\s_./-])/i.test(hay);
}

function imageFileHaystack(image) {
  let file = "";
  try {
    file = decodeURIComponent(new URL(String(image?.url ?? ""), "https://example.com").pathname);
  } catch {
    file = String(image?.url ?? "");
  }
  return `${image?.alt ?? ""} ${file}`;
}

/** Logos, wordmarks, charts, and diagrams lose the subject when a tile crops them. */
export function isGraphicImage(image) {
  return SKIP_IMAGE_RE.test(imageFileHaystack(image)) || shouldSkipWikiFile(imageFileHaystack(image));
}

/**
 * Share of the image that stays visible when a tile uses object-fit: cover.
 * 1 means the aspect ratios match. Below about 0.62 the crop cuts off the subject.
 */
export function cropVisibleShare(image, tileRatio = 1) {
  if (!image?.width || !image?.height || !tileRatio) return null;
  const ratio = image.width / image.height;
  return Math.min(ratio, tileRatio) / Math.max(ratio, tileRatio);
}

export function imageFitsTile(image, tileRatio = 1, minVisible = 0.62) {
  if (isGraphicImage(image) || isMapImage(image)) return false;
  const visible = cropVisibleShare(image, tileRatio);
  // Unknown size stays eligible until the browser reports natural dimensions.
  if (visible == null) return true;
  return visible >= minVisible;
}

export function collectSlideImages(page) {
  const presentation = page?.presentation ?? {};
  const broken = new Set(presentation.brokenImages ?? []);
  const out = [];
  const seen = new Set();
  const push = (image) => {
    const url = imageUrl(image);
    const key = imageIdentity(url);
    if (!url || seen.has(key) || broken.has(url) || isMapImage(image) || isGraphicImage({ ...image, url })) return;
    if (!/^https?:\/\//i.test(url)) return;
    seen.add(key);
    out.push({
      url,
      alt: String(image.alt ?? image.heroImageAlt ?? page?.title ?? "Topic image"),
      credit: String(image.credit ?? image.heroImageCredit ?? ""),
      width: Number(image.width ?? image.thumbWidth ?? 0) || 0,
      height: Number(image.height ?? image.thumbHeight ?? 0) || 0,
      sourceTitle: String(image.sourceTitle ?? ""),
    });
  };
  for (const image of presentation.images ?? []) push(image);
  if (presentation.heroImageUrl) {
    push({
      url: presentation.heroImageUrl,
      alt: presentation.heroImageAlt,
      credit: presentation.heroImageCredit,
      width: presentation.thumbWidth,
      height: presentation.thumbHeight,
    });
  }
  return rankSlideImages(out, page);
}

function placeTopic(page) {
  return /university|college|campus|school|museum|tower|bridge|park|reef|cathedral|station|airport|\bhall\b/i.test(
    `${page?.title ?? ""} ${page?.currentClaim ?? ""}`,
  );
}

function placePhotoScore(image) {
  const hay = imageFileHaystack(image);
  let score = 0;
  if (/campus|hall|building|quad|aerial|exterior|banner|clocktower|danforth|brookings|tower|bridge/i.test(hay)) score += 8;
  if (isPortraitImage(image)) score -= 5;
  if (/portrait|painting|bust|statue|president/i.test(hay)) score -= 4;
  return score;
}

/** For a place or campus, prefer a building photo over a portrait. */
export function rankSlideImages(images, page) {
  if (!placeTopic(page)) return images ?? [];
  return [...(images ?? [])].sort((a, b) => placePhotoScore(b) - placePhotoScore(a));
}

export function isWideImage(image) {
  if (!image?.width || !image?.height) return false;
  return image.width / image.height >= 1.55;
}

function imageRatio(image) {
  if (!image?.width || !image?.height) return 1;
  return image.width / image.height;
}

export function isPortraitImage(image) {
  return imageRatio(image) < 0.92;
}

/** Keep the ranked lead photo, then secondaries closest to square. */
export function orderSlideImages(images, layout = "") {
  if (!images?.length) return [];
  if (layout !== "mosaic" && layout !== "gallery" && layout !== "image-pair") return images;
  const ranked = images.map((image, index) => ({ image, index }));
  if (layout === "image-pair") return images;
  const hero = ranked[0];
  const rest = ranked
    .filter((row) => row.index !== hero.index)
    .sort((a, b) => Math.abs(imageRatio(a.image) - 1) - Math.abs(imageRatio(b.image) - 1) || a.index - b.index);
  return [hero.image, ...rest.map((row) => row.image)];
}

export function isBoilerplateFact(text) {
  return BOILERPLATE_RE.test(String(text ?? ""));
}

const TITLE_DANGLING =
  /^(?:a|an|the|and|or|but|of|to|for|in|on|at|by|with|from|that|this|is|are|was|were|be|been|as|if|than|then|so|mr|mrs|ms|dr|st)$/i;

function dropDanglingTitle(text) {
  const words = String(text ?? "").replace(/[,:;]+$/g, "").trim().split(/\s+/).filter(Boolean);
  while (words.length > 2 && TITLE_DANGLING.test(words[words.length - 1].replace(/[^A-Za-z]/g, ""))) {
    words.pop();
  }
  return words.join(" ");
}

function titleLooksUnfinished(title) {
  const words = String(title ?? "").split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const last = words[words.length - 1].replace(/[^A-Za-z]/g, "");
  return TITLE_DANGLING.test(last) || /^(?:it|make|do|go|get|say|can|will|would|could|should|must|might|have|has|had)$/i.test(last);
}

function contentTitleWindow(text) {
  const words = String(text ?? "").split(/\s+/).filter(Boolean);
  let best = "";
  let bestScore = -1;
  for (let start = 0; start < words.length; start += 1) {
    for (let count = 2; count <= 6 && start + count <= words.length; count += 1) {
      const slice = dropDanglingTitle(words.slice(start, start + count).join(" ").replace(/[.!?]+$/g, ""));
      if (slice.length < 8 || slice.length > 108 || titleLooksUnfinished(slice)) continue;
      if (/[,:;]/.test(slice) || /against$/i.test(slice)) continue;
      if (/^(?:a|an|the|and|or|but|of|to|for|in|on|at|by|with|from|that|can|will|would|could|should)\b/i.test(slice)) continue;
      const score =
        (/\d/.test(slice) ? 4 : 0) +
        (/\bown country\b/i.test(slice) ? 8 : 0) +
        (/\b(?:demonstrate|country|wages|debt|jobs|bankruptcies|economy)\b/i.test(slice) ? 5 : 0) +
        slice.split(/\s+/).filter((word) => word.length > 3 && !TITLE_DANGLING.test(word)).length;
      if (score > bestScore) {
        bestScore = score;
        best = slice;
      }
    }
  }
  return best;
}

function shortCompleteTitle(text) {
  const clean = String(text ?? "")
    .replace(/[\u2014\u2013]/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/[.!?]+$/g, "")
    .trim();
  if (!clean) return "";
  if (clean.length <= 108) {
    const trimmed = dropDanglingTitle(clean);
    if (trimmed.length >= 8 && !titleLooksUnfinished(trimmed)) return trimmed;
    const windowed = contentTitleWindow(clean);
    if (windowed) return windowed.charAt(0).toUpperCase() + windowed.slice(1);
    return trimmed || clean;
  }
  const clauses = clean
    .split(/\s*[,:;]\s*/)
    .map((clause) => dropDanglingTitle(clause))
    .filter((clause) => clause.length >= 12 && clause.length <= 108 && !titleLooksUnfinished(clause))
    .filter((clause) => !/^(?:a|an|the|and|or|but|of|to|for|in|on|at|by|with|from|when)\b/i.test(clause))
    .filter((clause) => !/^[a-z]/.test(clause));
  if (clauses[0] && clauses[1]) {
    const joined = `${clauses[0]}, ${clauses[1]}`;
    if (joined.length <= 108 && !titleLooksUnfinished(joined)) return joined;
  }
  if (clauses[0] && !/^[a-z]/.test(clauses[0])) return clauses[0];
  const cut = clean.slice(0, 80);
  const at = cut.lastIndexOf(" ");
  const shortened = dropDanglingTitle(at >= 12 ? cut.slice(0, at) : cut);
  if (
    shortened.length >= 8 &&
    !titleLooksUnfinished(shortened) &&
    !/^[a-z]/.test(shortened) &&
    !/^(?:i|we|they|he|she|you)\b/i.test(shortened) &&
    shortened.length >= clean.length
  ) {
    return shortened;
  }
  const windowed = contentTitleWindow(clean);
  if (windowed) return windowed.charAt(0).toUpperCase() + windowed.slice(1);
  return shortened || clean.slice(0, 80);
}

function weakSlideTitle(title, claim = "") {
  const clean = String(title ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return true;
  if (/^(?:have|has|had|is|are|was|were|did|do|does|been|being|gone)\b/i.test(clean)) return true;
  if (/^(?:ross|american|americans|america|united|united states|people|country|bush|reagan|states|hanoi)$/i.test(clean)) return true;
  if (/^(?:wikipedia|wikimedia(?: commons)?|britannica|debates\.org|encyclopedia britannica)$/i.test(clean)) return true;
  if (claim) {
    const claimClean = claim.replace(/[.!?]+$/g, "").trim();
    if (
      claimClean.length > clean.length + 8 &&
      claimClean.toLowerCase().startsWith(clean.toLowerCase())
    ) {
      return true;
    }
  }
  return false;
}

function cleanSlideSourceTitle(title) {
  let clean = String(title ?? "").replace(/\s+/g, " ").trim();
  for (let i = 0; i < 3; i += 1) {
    clean = clean.replace(/\s*[|\-]\s*(?:Liberty Mutual(?: Insurance)?|Wikipedia)\s*$/i, "").trim();
  }
  const parts = clean.split(/\s*\|\s*/).map((part) => part.trim()).filter(Boolean);
  if (parts.length > 1) clean = parts.find((part) => part.split(/\s+/).length >= 2) || parts[0];
  return clean.replace(/[.!?]+$/g, "").trim();
}

function knowledgePageTitle(page) {
  const fact = (page?.facts ?? []).find(
    (item) => (item?.provider === "knowledge" || item?.private === true) && item?.sourceTitle,
  );
  const clean = cleanSlideSourceTitle(fact?.sourceTitle ?? "");
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length < 2 || /^(?:liberty mutual(?: insurance)?|mutual|liberty|insurance)$/i.test(clean)) return "";
  return clean;
}

function usableSlideTitle(title, claim = "") {
  const clean = cleanSlideSourceTitle(title);
  if (!clean || clean.includes("…") || /[.!?]$/.test(clean)) return false;
  if (clean.length > 108 || titleLooksUnfinished(clean) || weakSlideTitle(clean, claim)) return false;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length < 2 && clean.length < 8) return false;
  if (/^(?:mutual|liberty|insurance)$/i.test(clean)) return false;
  return true;
}

export function slideTitleForPage(page) {
  const facts = page?.facts ?? [];
  const stored = cleanSlideSourceTitle(page?.title ?? "");
  const spoken = String(page?.claims?.[0]?.text ?? page?.currentClaim ?? "").replace(/[.!?]+$/g, "").trim();
  if (
    facts.some((fact) => fact?.provider === "knowledge" || fact?.private === true) &&
    stored.split(/\s+/).filter(Boolean).length >= 2 &&
    stored.toLowerCase() !== spoken.toLowerCase() &&
    !/^(?:liberty mutual(?: insurance)?|mutual|liberty|insurance)$/i.test(stored)
  ) {
    return shortCompleteTitle(stored).replace(/^./, (char) => char.toUpperCase());
  }
  const knowledgeTitle = knowledgePageTitle(page);
  if (knowledgeTitle) return shortCompleteTitle(knowledgeTitle).replace(/^./, (char) => char.toUpperCase());
  const cited = facts.find(
    (fact) => fact?.sourceTitle && !isBoilerplateFact(fact.text) && factMatchesPage(page, String(page?.title ?? ""), fact),
  );
  const sourceTitle = cleanSlideSourceTitle(cited?.sourceTitle ?? "");
  const claim = String(page?.claims?.[0]?.text ?? page?.currentClaim ?? facts[0]?.text ?? page?.title ?? "Topic").trim();
  const chosen =
    sourceTitle && usableSlideTitle(sourceTitle, claim)
      ? shortCompleteTitle(sourceTitle)
      : usableSlideTitle(String(page?.title ?? "").trim(), claim)
        ? shortCompleteTitle(String(page?.title ?? "").trim())
        : isBoilerplateFact(claim)
          ? shortCompleteTitle(String(page?.title ?? "").trim() || "Topic") || "Topic"
          : shortCompleteTitle(claim) || "Topic";
  return chosen.charAt(0).toUpperCase() + chosen.slice(1);
}

/** Photos that can fill a square tile without losing most of the frame. */
export function tileSafeImages(images) {
  return (images ?? []).filter((image) => imageFitsTile(image, 1));
}

export function chooseSlideLayout(page) {
  if (page?.continuationIndex) return "text";
  const images = collectSlideImages(page);
  const safe = tileSafeImages(images);
  const datapoints = page?.presentation?.datapoints ?? [];
  const hasFacts = (page?.facts?.length ?? 0) > 0;
  if (!hasFacts && images.length === 0) return "text";
  if (datapoints.length > 0 && safe.length === 0) return "data";
  if (safe.length === 0) {
    // A wide photo can still lead a wide frame. A wordmark or chart cannot.
    const wide = images.find((image) => imageFitsTile(image, 16 / 9, 0.55));
    return wide ? "image-wide" : images.some((image) => imageFitsTile(image, 4 / 3, 0.55)) ? "image-split" : "text";
  }
  if (datapoints.length > 0 && safe.length === 1) return "data";
  if (safe.length === 1) return isWideImage(safe[0]) && imageFitsTile(safe[0], 16 / 9, 0.55) ? "image-wide" : "image-split";
  if (safe.length === 2) {
    if (isWideImage(images[0]) && imageFitsTile(images[0], 16 / 9, 0.55)) return "image-wide";
    return "image-pair";
  }
  // A lone landscape lead does not belong in the tall gallery hero.
  if (safe.length < 3 && isWideImage(images[0]) && imageFitsTile(images[0], 16 / 9, 0.55)) return "image-wide";
  // Real topics often arrive with 8 images. Vary the visible layout and keep the rest in the gallery.
  const pick = layoutSeed(page) % 4;
  const squareCount = safe.filter((image) => Math.abs(imageRatio(image) - 1) <= 0.28).length;
  if (pick === 0) return isWideImage(safe[0]) ? "image-wide" : "image-split";
  if (pick === 1) return "image-pair";
  if (pick === 2) return squareCount >= 2 || safe.some(isPortraitImage) ? "mosaic" : "gallery";
  return "gallery";
}

function layoutSeed(page) {
  const raw = String(page?.id ?? page?.title ?? "");
  let hash = 0;
  for (const char of raw) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash;
}

export function slidePartsForPage(page) {
  const facts = page?.facts ?? [];
  if (!page?.id) return [];
  if (facts.length <= FACTS_PER_SLIDE) {
    return [{ id: page.id, page, continuation: false, part: 1, parts: 1 }];
  }
  const parts = Math.ceil(facts.length / FACTS_PER_SLIDE);
  return Array.from({ length: parts }, (_, index) => ({
    id: index === 0 ? page.id : `${page.id}::${index + 1}`,
    page: {
      ...page,
      facts: facts.slice(index * FACTS_PER_SLIDE, (index + 1) * FACTS_PER_SLIDE),
      continuationIndex: index,
      continuationTotal: parts,
      presentation:
        index === 0
          ? page.presentation
          : { ...(page.presentation ?? {}), images: [], datapoints: [], heroImageUrl: "" },
    },
    continuation: index > 0,
    part: index + 1,
    parts,
  }));
}

export function pageIdFromSlideId(slideId) {
  return String(slideId ?? "").split("::")[0] || "";
}

function factText(fact) {
  return String(fact?.text ?? "").trim();
}

function knowledgeHost(url) {
  try {
    return new URL(url).hostname === "knowledge.cntxt.app";
  } catch {
    return false;
  }
}

function citationChipLabel(fact, href) {
  if (fact?.provider === "knowledge" || fact?.private === true || knowledgeHost(href)) {
    return "Your knowledge";
  }
  const labeled = String(fact?.citationLabel ?? "").trim();
  if (labeled) return labeled;
  return sourceDomain(href);
}

function sourceLinksHtml(page) {
  const seen = new Set();
  const chips = [];
  for (const fact of page?.facts ?? []) {
    const href = String(fact?.sourceUrl ?? "").trim();
    const knowledge = fact?.provider === "knowledge" || fact?.private === true || knowledgeHost(href);
    const labelText = citationChipLabel(fact, href);
    // Two Wikipedia URLs still read as the same source chip.
    const key = knowledge ? `knowledge:${labelText}` : labelText.toLowerCase();
    if (seen.has(key)) continue;
    if (!knowledge && !/^https?:\/\//i.test(href)) continue;
    seen.add(key);
    const label = escapeHtml(labelText);
    if (knowledge) {
      chips.push(`<span class="topic-slide__source source-chip">${label}</span>`);
    } else {
      chips.push(
        `<a class="topic-slide__source source-chip" href="${escapeHtml(href)}" rel="noopener noreferrer" target="_blank">${label}</a>`,
      );
    }
  }
  if (!chips.length) return "";
  return `<p class="slide-sources" aria-label="Sources"><span class="slide-sources__label">Sources:</span> ${chips.join(", ")}</p>`;
}

function mediaFigure(image, { eager = false, extraClass = "" } = {}) {
  const w = image.width || 640;
  const h = image.height || 480;
  const portrait = isPortraitImage(image) ? " is-portrait" : "";
  const ratio = image.width && image.height ? (image.width / image.height).toFixed(3) : "";
  const ratioStyle = ratio ? ` style="--photo-ratio:${ratio}"` : "";
  const credit = image.credit
    ? `<figcaption class="topic-slide__credit">${escapeHtml(image.credit)}</figcaption>`
    : "";
  return `<figure class="slide-media ${extraClass}${portrait}"${ratioStyle}>
    <img class="topic-slide__img" src="${escapeHtml(image.url)}" alt="${escapeHtml(image.alt)}" width="${w}" height="${h}" loading="${
      eager ? "eager" : "lazy"
    }" decoding="async" data-slide-image="${escapeHtml(image.url)}">
    ${credit}
    <p class="slide-media__fallback" hidden>Image unavailable</p>
  </figure>`;
}

function supportListHtml(facts, startIndex = 1) {
  const items = facts
    .slice(startIndex)
    .map((fact) => factText(fact))
    .filter(Boolean)
    .map((text) => `<li>${escapeHtml(text)}</li>`);
  if (!items.length) return "";
  return `<ul class="topic-slide__support" aria-label="Supporting context">${items.join("")}</ul>`;
}

function headingHtml(model) {
  const continued = model.continuation
    ? `<p class="slide-continued">Continued, ${model.part} of ${model.parts}</p>`
    : "";
  return `<div class="topic-slide__heading">
    <p class="topic-slide__eyebrow">${escapeHtml(model.eyebrow)}</p>
    ${continued}
    <h3 class="topic-slide__title">${escapeHtml(model.title)}</h3>
  </div>`;
}

function keyFactHtml(text) {
  if (!text) return "";
  return `<p class="topic-slide__insight">${escapeHtml(text)}</p>`;
}

function spokenHtml(hook) {
  if (!hook) return "";
  return `<p class="spoken-hook">"${escapeHtml(hook)}"</p>`;
}

function normalizeCopy(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function factRepeatsTitle(title, fact) {
  const heading = normalizeCopy(title);
  const body = normalizeCopy(fact).replace(/^(?:the|a|an)\s+/, "");
  if (!heading || !body) return false;
  if (heading === body) return true;
  // Wikipedia leads often restate the title, then add the actual fact.
  return heading.length >= 8 && body.startsWith(heading) && body.length <= heading.length + 48;
}

function displayFact(title, fact) {
  const text = String(fact ?? "").trim();
  if (!factRepeatsTitle(title, text)) return text;
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stripped = text.replace(new RegExp(`^(?:the|a|an)\\s+${escaped}\\s*(?:is|was|are|were)?\\s*|^${escaped}\\s*(?:is|was|are|were)?\\s*`, "i"), "").trim();
  if (stripped.length >= 24 && normalizeCopy(stripped) !== normalizeCopy(title)) {
    return stripped.charAt(0).toUpperCase() + stripped.slice(1);
  }
  return "";
}

const WEAK_MATCH_TOKENS = new Set([
  "which",
  "where",
  "there",
  "their",
  "about",
  "during",
  "united",
  "states",
  "after",
  "before",
  "being",
  "other",
]);

function distinctiveTokens(value) {
  return normalizeCopy(value)
    .split(" ")
    .filter((token) => token.length > 3 && !WEAK_MATCH_TOKENS.has(token));
}

export function factMatchesPage(page, title, fact) {
  const source = String(fact?.sourceTitle ?? "").trim();
  if (!source) return true;
  const pageHay = normalizeCopy(`${title} ${page?.title ?? ""}`);
  const sourceNorm = normalizeCopy(source);
  if (!pageHay || !sourceNorm) return true;
  if (pageHay.includes(sourceNorm) || sourceNorm.includes(normalizeCopy(title)) || sourceNorm.includes(normalizeCopy(page?.title ?? ""))) {
    return true;
  }
  const pageTokens = distinctiveTokens(pageHay);
  const sourceTokens = distinctiveTokens(sourceNorm);
  if (sourceTokens.some((token) => pageHay.includes(token))) return true;
  if (pageTokens.some((token) => sourceNorm.includes(token))) return true;
  // A cited sentence can name the topic even when the article title is broader.
  // Match the page title only. A claim sentence can contain "which" without being about Which?.
  const factNorm = normalizeCopy(fact?.text ?? "");
  return pageTokens.some((token) => factNorm.includes(token));
}

function hookRepeatsTitle(title, hook) {
  const norm = (value) =>
    String(value ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const heading = norm(title);
  const spoken = norm(hook);
  if (!heading || !spoken) return false;
  if (heading === spoken) return true;
  // A quote that only adds a few trailing words is the same line as the title.
  if (spoken.startsWith(heading) && spoken.length <= heading.length + 24) return true;
  if (heading.startsWith(spoken) && heading.length <= spoken.length + 24) return true;
  // A longer quote that still contains the slide title repeats the same line.
  if (heading.length >= 18 && spoken.includes(heading)) return true;
  return false;
}

function factFitsSlide(page, title, text) {
  const hay = [title, page?.currentClaim, ...(page?.claims ?? []).map((claim) => claim?.text)]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (!hay.trim()) return true;
  const numbers = String(text ?? "").match(/\$?\d+(?:\.\d+)?%?/g) ?? [];
  // Ignore incidental counts like "Fact 1". A real figure that never appears in the claim is the wrong lead.
  const figures = numbers.filter((token) => {
    const bare = token.replace(/[%$]/g, "");
    if (/[%$]|\.\d/.test(token)) return true;
    // A year is context, not a statistic that has to be repeated in the claim.
    if (/^(?:19|20)\d{2}$/.test(bare)) return false;
    return /\d{2,}/.test(bare);
  });
  if (!figures.length) return true;
  if (figures.some((token) => hay.includes(token.replace(/[%$]/g, "")) || hay.includes(token.toLowerCase()))) return true;
  const words = String(text ?? "").toLowerCase().match(/[a-z]{5,}/g) ?? [];
  const skip = new Set(["about", "during", "united", "states", "percent", "their", "there", "which", "where"]);
  return words.some((word) => !skip.has(word) && hay.includes(word));
}

function datapointHtml(datapoints) {
  if (!datapoints?.length) return "";
  const cards = datapoints
    .slice(0, 3)
    .map((point, index) => {
      const unit = point.unit ? `<span class="topic-slide__hero-unit">${escapeHtml(point.unit)}</span>` : "";
      const cls = index === 0 ? "topic-slide__hero-stat" : "topic-slide__hero-stat topic-slide__hero-stat--secondary";
      const long = String(point.value ?? "").length > 8 ? " is-long" : "";
      return `<div class="${cls}"><span class="topic-slide__hero-value${long}">${escapeHtml(point.value)}</span>${unit}<span class="slide-stat__label">${escapeHtml(
        point.label ?? "",
      )}</span></div>`;
    })
    .join("");
  const comparable = datapoints.slice(0, 3);
  const units = new Set(comparable.map((point) => String(point.unit ?? "").trim().toLowerCase()));
  const bars =
    comparable.length >= 2 && units.size === 1
      ? `<div class="slide-bars" aria-hidden="true">${comparable
          .map((point, index) => {
            const n = Number(String(point.value).replace(/[^\d.]/g, ""));
            const max = Math.max(
              ...comparable.map((row) => Number(String(row.value).replace(/[^\d.]/g, "")) || 1),
            );
            const pct = Number.isFinite(n) && max > 0 ? Math.max(12, Math.round((n / max) * 100)) : 40 + index * 10;
            return `<span class="slide-bars__row"><span class="slide-bars__fill" style="--bar:${pct}%"></span></span>`;
          })
          .join("")}</div>`
      : "";
  return `<div class="slide-data">${cards}${bars}</div>`;
}

function gallerySheetHtml(images) {
  const thumbs = images
    .map(
      (image, index) =>
        `<button type="button" class="slide-gallery__thumb" data-gallery-index="${index}" aria-label="Open image ${index + 1} of ${
          images.length
        }">${mediaFigure(image)}</button>`,
    )
    .join("");
  return `<button type="button" class="slide-gallery__open" data-gallery-open>View ${images.length} images</button>
    <div class="slide-gallery__sheet" hidden data-gallery-sheet role="dialog" aria-modal="true" aria-label="Image gallery" tabindex="-1">
      <div class="slide-gallery__track" data-gallery-track>${thumbs}</div>
      <div class="slide-gallery__nav">
        <button type="button" class="icon-btn" data-gallery-prev aria-label="Previous image"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg></button>
        <p class="slide-gallery__count" data-gallery-count>1 of ${images.length}</p>
        <button type="button" class="icon-btn" data-gallery-next aria-label="Next image"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg></button>
        <button type="button" class="btn-ghost" data-gallery-close>Close gallery</button>
      </div>
    </div>`;
}

function galleryHtml(images, galleryImages = images) {
  // Two square secondary tiles keep faces intact. Extra images stay in the gallery.
  const preview = images.slice(0, 3);
  const sheetImages = [
    ...preview,
    ...galleryImages.filter((image) => !preview.some((shown) => shown.url === image.url)),
  ];
  return `<div class="slide-gallery" data-gallery>
    <div class="slide-gallery__mosaic" data-count="${preview.length}">${preview
      .map(
        (image, index) =>
          `<button type="button" class="slide-gallery__tile${index === 0 ? " slide-media--hero" : ""}" data-gallery-index="${index}" aria-label="${escapeHtml(
            image.alt || `Open image ${index + 1} of ${sheetImages.length}`,
          )}">${mediaFigure(image, { extraClass: index === 0 ? "slide-media--hero" : "" })}</button>`,
      )
      .join("")}</div>
    ${gallerySheetHtml(sheetImages)}
  </div>`;
}

function withGalleryAccess(visibleHtml, images) {
  if (images.length < 2) return visibleHtml;
  return `<div class="slide-gallery slide-gallery--compact" data-gallery>
    ${visibleHtml}
    ${gallerySheetHtml(images)}
  </div>`;
}

function bodyCopyHtml(model) {
  const figures =
    model.layout !== "data" && model.datapoints?.length ? datapointHtml(model.datapoints) : "";
  return `${headingHtml(model)}
    ${figures}
    ${keyFactHtml(model.keyFact)}
    ${supportListHtml(model.facts, model.keyFact ? 1 : 0)}
    ${spokenHtml(model.hook)}
    ${sourceLinksHtml({ ...model.page, facts: model.facts })}`;
}

export function buildSlideModel(page, helpers = {}) {
  const title = helpers.title ?? slideTitleForPage(page);
  const facts = (page?.facts ?? [])
    .filter(
      (fact) =>
        !isBoilerplateFact(fact?.text) &&
        factFitsSlide(page, title, fact?.text) &&
        factMatchesPage(page, title, fact),
    )
    .map((fact) => {
      const cleaned = displayFact(title, factText(fact));
      return cleaned ? { ...fact, text: cleaned } : null;
    })
    .filter(Boolean);
  const eyebrow = helpers.eyebrow ?? "";
  const rawHook = helpers.hook ?? "";
  const allowedFacts = new Set(facts.map((fact) => normalizeCopy(factText(fact))));
  const helperKey = String(helpers.keyFact ?? "").trim();
  // Helpers can pass the raw first citation. Keep it only when that citation survived the page match.
  const helperAllowed =
    helperKey &&
    (allowedFacts.has(normalizeCopy(helperKey)) || allowedFacts.has(normalizeCopy(displayFact(title, helperKey))));
  const rawKey = helperAllowed ? helperKey : factText(facts[0]);
  const fittedKey = rawKey && factFitsSlide(page, title, rawKey) ? rawKey : factText(facts[0]);
  let keyFact = fittedKey && isBoilerplateFact(fittedKey) ? factText(facts[0]) : fittedKey;
  keyFact = keyFact ? displayFact(title, keyFact) || factText(facts[0]) : "";
  const claim = String(page?.currentClaim ?? "").trim();
  // When every cited fact is boilerplate, keep the spoken claim so the card is not title-only.
  if ((!keyFact || keyFact === title) && claim && claim !== title) keyFact = claim;
  const hook =
    hookRepeatsTitle(title, rawHook) || hookRepeatsTitle(keyFact, rawHook) ? "" : rawHook;
  const layout = helpers.layout ?? chooseSlideLayout(page);
  const collected = collectSlideImages(page);
  const safe = tileSafeImages(collected);
  const frameRatio = layout === "image-wide" ? 16 / 9 : layout === "image-split" || layout === "data" ? 4 / 3 : 1;
  const fitted = collected.filter((image) => imageFitsTile(image, frameRatio, 0.55));
  const visible = layout === "gallery" || layout === "mosaic" || layout === "image-pair" ? safe : fitted.length ? fitted : safe;
  const images = orderSlideImages(visible, layout);
  return {
    page: { ...page, facts: page?.facts ?? [] },
    facts,
    title,
    eyebrow,
    hook,
    keyFact: keyFact && normalizeCopy(keyFact) !== normalizeCopy(title) ? keyFact : "",
    layout,
    images,
    galleryImages: collected,
    datapoints: page?.presentation?.datapoints ?? [],
    continuation: Boolean(page?.continuationIndex),
    part: (page?.continuationIndex ?? 0) + 1,
    parts: page?.continuationTotal ?? 1,
  };
}

export function renderSlideFrameHtml(page, helpers = {}) {
  const model = buildSlideModel(page, helpers);
  const layout = model.layout;
  const images = model.images;
  const galleryImages = model.galleryImages?.length ? model.galleryImages : images;
  let media = "";
  if (layout === "data") {
    media = `<div class="slide-layout__media slide-layout__media--data">${
      images[0] ? mediaFigure(images[0], { eager: true }) : ""
    }${datapointHtml(model.datapoints)}</div>`;
  } else if (layout === "image-split") {
    media = images[0]
      ? `<div class="slide-layout__media">${withGalleryAccess(mediaFigure(images[0], { eager: true }), galleryImages)}</div>`
      : "";
  } else if (layout === "image-wide") {
    media = images[0]
      ? `<div class="slide-layout__media slide-layout__media--wide">${withGalleryAccess(mediaFigure(images[0], { eager: true }), galleryImages)}</div>`
      : "";
  } else if (layout === "image-pair") {
    media = `<div class="slide-layout__media slide-layout__media--pair">${withGalleryAccess(
      images
        .slice(0, 2)
        .map((image) => mediaFigure(image, { eager: true }))
        .join(""),
      galleryImages,
    )}</div>`;
  } else if (layout === "mosaic") {
    media = `<div class="slide-layout__media">${galleryHtml(images, galleryImages)}</div>`;
  } else if (layout === "gallery") {
    media = `<div class="slide-layout__media">${galleryHtml(images, galleryImages)}</div>`;
  }

  const loading =
    !media && (page?.presentation?.imageStatus === "loading" || helpers.imageLoading)
      ? `<div class="slide-layout__media"><div class="slide-media slide-media--loading" aria-hidden="true"></div></div>`
      : "";

  return `<div class="topic-slide__frame topic-slide__frame--present slide-layout slide-layout--${layout}${
    media || loading ? "" : " topic-slide__frame--no-image"
  }" data-layout="${layout}">
    ${media || loading}
    <div class="topic-slide__body slide-layout__body">
      ${bodyCopyHtml(model)}
    </div>
  </div>`;
}

function markBroken(img) {
  const figure = img.closest(".slide-media");
  figure?.classList.add("is-broken");
  img.hidden = true;
  const fallback = figure?.querySelector(".slide-media__fallback");
  if (fallback) fallback.hidden = false;
}

export function bindSlideInteractions(root, { onBrokenImage, onImageMeasured } = {}) {
  if (!root) return;
  for (const img of root.querySelectorAll("img[data-slide-image]")) {
    if (img.dataset.bound === "1") continue;
    img.dataset.bound = "1";
    const reportSize = () => {
      if (img.naturalWidth && img.naturalHeight) {
        onImageMeasured?.(img.getAttribute("data-slide-image"), img.naturalWidth, img.naturalHeight);
      }
    };
    img.addEventListener("error", () => {
      markBroken(img);
      onBrokenImage?.(img.getAttribute("data-slide-image"));
    });
    if (img.complete) reportSize();
    else img.addEventListener("load", reportSize);
  }

  for (const gallery of root.querySelectorAll("[data-gallery]")) {
    bindGallery(gallery);
  }
}

function focusableIn(root) {
  return [...root.querySelectorAll("button, [href], [tabindex]:not([tabindex='-1'])")].filter(
    (node) => !node.hasAttribute("disabled") && node.getClientRects().length > 0,
  );
}

function bindGallery(gallery) {
  if (!gallery || gallery.dataset.bound === "1") return;
  gallery.dataset.bound = "1";
  const sheet = gallery.querySelector("[data-gallery-sheet]");
  const track = gallery.querySelector("[data-gallery-track]");
  const countEl = gallery.querySelector("[data-gallery-count]");
  const thumbs = [...gallery.querySelectorAll("[data-gallery-track] [data-gallery-index]")];
  let index = 0;
  let lastFocus = null;

  const paint = () => {
    thumbs.forEach((thumb, i) => thumb.classList.toggle("is-active", i === index));
    if (countEl) countEl.textContent = `${index + 1} of ${thumbs.length}`;
    const active = thumbs[index];
    active?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  };

  const open = (next = 0, trigger) => {
    index = next;
    lastFocus = trigger instanceof HTMLElement ? trigger : document.activeElement;
    if (sheet) sheet.hidden = false;
    gallery.classList.add("is-open");
    paint();
    (gallery.querySelector("[data-gallery-close]") ?? sheet)?.focus();
  };
  const close = () => {
    if (sheet) sheet.hidden = true;
    gallery.classList.remove("is-open");
    if (lastFocus instanceof HTMLElement) lastFocus.focus();
    else gallery.querySelector("[data-gallery-open]")?.focus();
  };

  gallery.querySelector("[data-gallery-open]")?.addEventListener("click", (event) => open(0, event.currentTarget));
  gallery.querySelector("[data-gallery-close]")?.addEventListener("click", close);
  gallery.querySelector("[data-gallery-prev]")?.addEventListener("click", () => {
    index = (index - 1 + thumbs.length) % thumbs.length;
    paint();
  });
  gallery.querySelector("[data-gallery-next]")?.addEventListener("click", () => {
    index = (index + 1) % thumbs.length;
    paint();
  });
  for (const tile of gallery.querySelectorAll(".slide-gallery__tile")) {
    tile.addEventListener("click", () => {
      open(Number(tile.getAttribute("data-gallery-index") ?? 0), tile);
    });
  }
  sheet?.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === "Tab") {
      const nodes = focusableIn(sheet);
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      index = (index - 1 + thumbs.length) % thumbs.length;
      paint();
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      index = (index + 1) % thumbs.length;
      paint();
    }
  });
  let startX = 0;
  track?.addEventListener(
    "touchstart",
    (event) => {
      startX = event.changedTouches[0]?.clientX ?? 0;
    },
    { passive: true },
  );
  track?.addEventListener(
    "touchend",
    (event) => {
      const delta = (event.changedTouches[0]?.clientX ?? 0) - startX;
      if (Math.abs(delta) < 40) return;
      index = delta > 0 ? (index - 1 + thumbs.length) % thumbs.length : (index + 1) % thumbs.length;
      paint();
    },
    { passive: true },
  );
}

export function shouldSkipWikiFile(title) {
  const name = String(title ?? "");
  if (/\.(svg|ogv|oga|ogg|ogx|webm|mp3|wav|flac|mid|midi|pdf|djvu|tif|tiff)$/i.test(name)) {
    return true;
  }
  return SKIP_IMAGE_RE.test(name);
}
