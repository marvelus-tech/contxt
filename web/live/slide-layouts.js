/**
 * Predefined context-slide layouts. Chooses a layout from real page content:
 * cited facts, datapoints, and Wikipedia images already attached to the page.
 */

export const FACTS_PER_SLIDE = 3;

const SKIP_IMAGE_RE =
  /(?:^|\/)(?:icon|logo|flag_of|commons-logo|wiktionary|wikidata|edit-|question_book|ambox|symbol_|padlock|folder|nuvola|crystal_|gnome-|oojs|semi-protection|red_pog|blue_pog|increase|decrease|steady|portal-)/i;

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

export function collectSlideImages(page) {
  const presentation = page?.presentation ?? {};
  const broken = new Set(presentation.brokenImages ?? []);
  const out = [];
  const seen = new Set();
  const push = (image) => {
    const url = imageUrl(image);
    if (!url || seen.has(url) || broken.has(url)) return;
    if (!/^https?:\/\//i.test(url)) return;
    seen.add(url);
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
  return out;
}

export function isWideImage(image) {
  if (!image?.width || !image?.height) return false;
  return image.width / image.height >= 1.55;
}

export function chooseSlideLayout(page) {
  const images = collectSlideImages(page);
  const datapoints = page?.presentation?.datapoints ?? [];
  const hasFacts = (page?.facts?.length ?? 0) > 0;
  if (!hasFacts && images.length === 0) return "text";
  if (datapoints.length > 0 && images.length === 0) return "data";
  if (images.length === 0) return "text";
  if (datapoints.length > 0 && images.length === 1) return "data";
  if (images.length === 1) return isWideImage(images[0]) ? "image-wide" : "image-split";
  if (images.length === 2) return "image-pair";
  if (images.length <= 4) return "mosaic";
  return "gallery";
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

function sourceLinksHtml(page) {
  const seen = new Set();
  const chips = [];
  for (const fact of page?.facts ?? []) {
    const href = String(fact?.sourceUrl ?? "").trim();
    if (!/^https?:\/\//i.test(href) || seen.has(href)) continue;
    seen.add(href);
    chips.push(
      `<a class="topic-slide__source source-chip" href="${escapeHtml(href)}" rel="noopener noreferrer" target="_blank">${escapeHtml(
        sourceDomain(href),
      )}</a>`,
    );
  }
  if (!chips.length) return "";
  return `<div class="slide-sources" aria-label="Sources">${chips.join("")}</div>`;
}

function mediaFigure(image, { eager = false, extraClass = "" } = {}) {
  const w = image.width || 640;
  const h = image.height || 480;
  const credit = image.credit
    ? `<figcaption class="topic-slide__credit">${escapeHtml(image.credit)}</figcaption>`
    : "";
  return `<figure class="slide-media ${extraClass}">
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

function datapointHtml(datapoints) {
  if (!datapoints?.length) return "";
  const cards = datapoints
    .slice(0, 3)
    .map((point, index) => {
      const unit = point.unit ? `<span class="topic-slide__hero-unit">${escapeHtml(point.unit)}</span>` : "";
      const cls = index === 0 ? "topic-slide__hero-stat" : "topic-slide__hero-stat topic-slide__hero-stat--secondary";
      return `<div class="${cls}"><span class="topic-slide__hero-value">${escapeHtml(point.value)}</span>${unit}<span class="slide-stat__label">${escapeHtml(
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

function galleryHtml(images) {
  const thumbs = images
    .map(
      (image, index) =>
        `<button type="button" class="slide-gallery__thumb" data-gallery-index="${index}" aria-label="Open image ${index + 1} of ${
          images.length
        }">${mediaFigure(image)}</button>`,
    )
    .join("");
  const preview = images.slice(0, 4);
  return `<div class="slide-gallery" data-gallery>
    <div class="slide-gallery__mosaic" data-count="${preview.length}">${preview
      .map((image, index) => mediaFigure(image, { extraClass: index === 0 ? "slide-media--hero" : "" }))
      .join("")}</div>
    <button type="button" class="btn-tonal slide-gallery__open" data-gallery-open>View ${images.length} images</button>
    <div class="slide-gallery__sheet" hidden data-gallery-sheet>
      <div class="slide-gallery__track" data-gallery-track>${thumbs}</div>
      <div class="slide-gallery__nav">
        <button type="button" class="icon-btn" data-gallery-prev aria-label="Previous image"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg></button>
        <p class="slide-gallery__count" data-gallery-count>1 of ${images.length}</p>
        <button type="button" class="icon-btn" data-gallery-next aria-label="Next image"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg></button>
        <button type="button" class="btn-ghost" data-gallery-close>Close gallery</button>
      </div>
    </div>
  </div>`;
}

function bodyCopyHtml(model) {
  return `${headingHtml(model)}
    ${keyFactHtml(model.keyFact)}
    ${supportListHtml(model.facts, model.keyFact ? 1 : 0)}
    ${spokenHtml(model.hook)}
    ${sourceLinksHtml(model.page)}`;
}

export function buildSlideModel(page, helpers = {}) {
  const facts = page?.facts ?? [];
  const title = helpers.title ?? String(page?.title ?? "Topic");
  const eyebrow = helpers.eyebrow ?? "";
  const hook = helpers.hook ?? "";
  const keyFact = helpers.keyFact ?? factText(facts[0]);
  const layout = helpers.layout ?? chooseSlideLayout(page);
  return {
    page,
    facts,
    title,
    eyebrow,
    hook,
    keyFact: keyFact && keyFact !== title ? keyFact : factText(facts[0]),
    layout,
    images: collectSlideImages(page),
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
  let media = "";
  if (layout === "data") {
    media = `<div class="slide-layout__media slide-layout__media--data">${
      images[0] ? mediaFigure(images[0], { eager: true }) : ""
    }${datapointHtml(model.datapoints)}</div>`;
  } else if (layout === "image-split") {
    media = images[0] ? `<div class="slide-layout__media">${mediaFigure(images[0], { eager: true })}</div>` : "";
  } else if (layout === "image-wide") {
    media = images[0] ? `<div class="slide-layout__media slide-layout__media--wide">${mediaFigure(images[0], { eager: true })}</div>` : "";
  } else if (layout === "image-pair") {
    media = `<div class="slide-layout__media slide-layout__media--pair">${images
      .slice(0, 2)
      .map((image) => mediaFigure(image, { eager: true }))
      .join("")}</div>`;
  } else if (layout === "mosaic") {
    const mosaic = images.slice(0, 4);
    media = `<div class="slide-layout__media slide-layout__media--mosaic" data-count="${mosaic.length}">${mosaic
      .map((image, index) => mediaFigure(image, { extraClass: index === 0 ? "slide-media--hero" : "" }))
      .join("")}</div>`;
  } else if (layout === "gallery") {
    media = `<div class="slide-layout__media">${galleryHtml(images)}</div>`;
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

export function bindSlideInteractions(root, { onBrokenImage } = {}) {
  if (!root) return;
  for (const img of root.querySelectorAll("img[data-slide-image]")) {
    if (img.dataset.bound === "1") continue;
    img.dataset.bound = "1";
    img.addEventListener("error", () => {
      markBroken(img);
      onBrokenImage?.(img.getAttribute("data-slide-image"));
    });
  }

  const gallery = root.querySelector("[data-gallery]");
  if (!gallery || gallery.dataset.bound === "1") return;
  gallery.dataset.bound = "1";
  const sheet = gallery.querySelector("[data-gallery-sheet]");
  const track = gallery.querySelector("[data-gallery-track]");
  const countEl = gallery.querySelector("[data-gallery-count]");
  const thumbs = [...gallery.querySelectorAll("[data-gallery-index]")];
  let index = 0;

  const paint = () => {
    thumbs.forEach((thumb, i) => thumb.classList.toggle("is-active", i === index));
    if (countEl) countEl.textContent = `${index + 1} of ${thumbs.length}`;
    const active = thumbs[index];
    active?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  };

  const open = (next = 0) => {
    index = next;
    if (sheet) sheet.hidden = false;
    gallery.classList.add("is-open");
    paint();
    gallery.querySelector("[data-gallery-close]")?.focus();
  };
  const close = () => {
    if (sheet) sheet.hidden = true;
    gallery.classList.remove("is-open");
    gallery.querySelector("[data-gallery-open]")?.focus();
  };

  gallery.querySelector("[data-gallery-open]")?.addEventListener("click", () => open(0));
  gallery.querySelector("[data-gallery-close]")?.addEventListener("click", close);
  gallery.querySelector("[data-gallery-prev]")?.addEventListener("click", () => {
    index = (index - 1 + thumbs.length) % thumbs.length;
    paint();
  });
  gallery.querySelector("[data-gallery-next]")?.addEventListener("click", () => {
    index = (index + 1) % thumbs.length;
    paint();
  });
  for (const thumb of gallery.querySelectorAll(".slide-gallery__mosaic .slide-media")) {
    thumb.addEventListener("click", () => {
      const i = [...gallery.querySelectorAll(".slide-gallery__mosaic .slide-media")].indexOf(thumb);
      open(Math.max(0, i));
    });
  }
  sheet?.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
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
  if (/\.svg$/i.test(name)) return true;
  return SKIP_IMAGE_RE.test(name);
}
