/** Insight carousel, moments sheet, and hero. Shared by live record and baked sessions. */

const FEED_TYPES = new Set([
  "page-created",
  "page-updated",
  "claim-not-checkable",
  "duplicate-merged",
]);

const TYPE_LABEL = {
  "page-updated": "Updated",
  "claim-not-checkable": "Skipped",
  "duplicate-merged": "Merged",
};

const SHEET_KEY = "cntxt_moments_open_v1";
const HOOK_MAX = 120;
const HEADLINE_MAX = 56;

const EMPTY_HERO =
  '<p class="muted">Speak a checkable claim. Cited facts from Wikipedia land here as you talk.</p>';

const EMPTY_HERO_LIVE_NO_FACTS =
  '<p class="muted">No cited facts on this moment yet. Name a date, person, or number we can verify on Wikipedia.</p>';

const EMPTY_HERO_SKIPPED =
  '<p class="muted">We could not verify this from Wikipedia. Try a specific date, name, or number.</p>';

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sourceDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "Source";
  }
}

function truncate(text, max) {
  const t = String(text ?? "").trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1).trimEnd()}…`;
}

function formatClock(ms) {
  const total = Math.max(0, Math.floor(Number(ms) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function cleanSpokenQuote(text) {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Topic titles are often three stemmed tokens; prefer a real quote when that reads as junk. */
function looksLikeTokenTitle(title, claim) {
  const t = cleanSpokenQuote(title);
  if (!t) return true;
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 4) return false;
  const claimText = cleanSpokenQuote(claim);
  if (!claimText) return false;
  const titleNorm = normalizeForCompare(t);
  const claimNorm = normalizeForCompare(claimText);
  if (titleNorm && claimNorm && claimNorm.length > titleNorm.length + 10) {
    if (claimNorm.includes(titleNorm) || titleNorm.split(" ").every((w) => claimNorm.includes(w))) {
      return true;
    }
  }
  return words.every((word) => /^[A-Z][\p{L}\p{N}'-]*$/u.test(word));
}

function primaryClaimText(page) {
  const fromCurrent = cleanSpokenQuote(page?.currentClaim);
  if (fromCurrent) return fromCurrent;
  const claims = page?.claims;
  if (claims?.length) return cleanSpokenQuote(claims[claims.length - 1]?.text);
  return "";
}

function insightHeadline(page, liveMode = false) {
  if (!page) return "Moment";
  const fact = page.facts?.[0]?.text;
  if (fact) return truncate(fact, HEADLINE_MAX);
  const claim = primaryClaimText(page);
  if (liveMode && claim) {
    const quote = truncate(claim, HEADLINE_MAX - 2);
    return `"${quote}"`;
  }
  if (page.title && !(claim && looksLikeTokenTitle(page.title, claim))) {
    return truncate(page.title, HEADLINE_MAX);
  }
  if (claim) {
    return liveMode ? `"${truncate(claim, HEADLINE_MAX - 2)}"` : truncate(claim, HEADLINE_MAX);
  }
  if (page.title) return truncate(page.title, HEADLINE_MAX);
  return "Moment";
}

function isPlaceholderSpeaker(speaker) {
  if (speaker == null || speaker === "") return true;
  return speaker === "Speaker 0" || speaker === 0 || speaker === "0";
}

function formatSpeaker(speaker, liveMode) {
  const raw = String(speaker ?? "").trim();
  if (!raw) return liveMode ? "" : "Unknown speaker";
  if (liveMode && isPlaceholderSpeaker(speaker)) return "You";
  return raw;
}

function normalizeForCompare(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hookRedundantWithFact(page) {
  const fact = page?.facts?.[0]?.text;
  const claim = page?.currentClaim;
  if (!fact || !claim) return false;
  const a = normalizeForCompare(fact);
  const b = normalizeForCompare(claim);
  if (!a || !b) return false;
  if (a === b) return true;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length > b.length ? a : b;
  if (shorter.length >= 24 && longer.startsWith(shorter.slice(0, Math.min(48, shorter.length)))) {
    return true;
  }
  return false;
}

function spokenHook(page) {
  if (hookRedundantWithFact(page)) return "";
  return truncate(primaryClaimText(page), HOOK_MAX);
}

/**
 * @param {Record<string, HTMLElement | null | undefined>} refs
 * @param {{ mode?: 'live' | 'session' }} [options]
 */
export function createInsightWorkspace(refs, options = {}) {
  const live = (options.mode ?? "live") === "live";

  const workspaceEl = refs.workspaceEl;
  const feedEl = refs.feedEl;
  const detailEl = refs.detailEl;
  const searchEl = refs.searchEl;
  const carouselCount = refs.carouselCount;
  const momentsPeek = refs.momentsPeek;
  const momentsPanel = refs.momentsPanel;
  const btnBrowse = refs.btnBrowse;
  const btnCloseMoments = refs.btnCloseMoments;
  const btnPrev = refs.btnPrev;
  const btnNext = refs.btnNext;
  const btnTimeline = refs.btnTimeline ?? null;
  const researchNote = refs.researchNote ?? null;
  const sessionMeta = refs.sessionMeta ?? null;

  let pages = [];
  let timeline = [];
  let pageById = new Map();
  let pageOrder = [];
  const createdAt = new Map();
  let feedEvents = [];
  let filter = "all";
  let selectedId = null;
  const feedNodes = [];
  let momentsOpen = false;
  let ready = false;
  let lastSnapshot = null;
  let lastHeroPageId = null;
  const factCountsByPage = new Map();
  const seenFeedKeys = new Set();

  function feedEventKey(event) {
    return `${event.type}|${event.refId ?? ""}|${event.mediaMs ?? 0}|${String(event.claim ?? "").slice(0, 80)}`;
  }

  function markEnterAnimation(el) {
    if (!el || !live) return;
    el.dataset.animate = "enter";
    window.setTimeout(() => {
      delete el.dataset.animate;
    }, 480);
  }

  function setMomentsOpen(open) {
    momentsOpen = open;
    workspaceEl?.classList.toggle("moments-open", open);
    btnBrowse?.setAttribute("aria-expanded", String(open));
    btnTimeline?.setAttribute("aria-expanded", String(open));
    if (live) {
      if (momentsPanel) momentsPanel.hidden = !open;
    } else if (window.matchMedia("(max-width: 820px)").matches) {
      if (momentsPanel) momentsPanel.hidden = !open;
    } else if (momentsPanel) {
      momentsPanel.hidden = false;
    }
    try {
      sessionStorage.setItem(SHEET_KEY, open ? "1" : "0");
    } catch {
      /* ignore */
    }
  }

  function eventMatchesFilter(event) {
    return filter === "all" || event.type === filter;
  }

  function skippedClaimEventForPage(page) {
    if (!page) return null;
    const claimNorm = normalizeForCompare(primaryClaimText(page));
    return (
      feedEvents.find(
        (event) =>
          event.type === "claim-not-checkable" &&
          (event.refId === page.id ||
            (claimNorm && event.claim && normalizeForCompare(event.claim) === claimNorm)),
      ) ?? null
    );
  }

  function skipReasonForPage(page) {
    const match = skippedClaimEventForPage(page);
    const reason = String(match?.detail ?? match?.message ?? match?.reason ?? "").trim();
    if (!reason || reason === "not checkable") return "";
    return reason;
  }

  function skippedHeroCopy(page) {
    const reason = skipReasonForPage(page);
    if (!reason) return EMPTY_HERO_SKIPPED;
    return `${EMPTY_HERO_SKIPPED}<p class="muted skip-reason">${escapeHtml(reason)}</p>`;
  }

  function feedRowLabel(event, page) {
    if (page) return insightHeadline(page, live);
    if (event.claim) {
      const whoLabel = formatSpeaker(event.speaker, live);
      const who = whoLabel ? `${whoLabel}: ` : "";
      let label = `${who}${event.claim}`;
      if (event.type === "claim-not-checkable") {
        const reason = String(event.detail ?? event.message ?? event.reason ?? "").trim();
        if (reason && reason !== "not checkable") label = `${label} (${reason})`;
      }
      return truncate(label, HEADLINE_MAX);
    }
    return truncate(event.detail || "Moment", HEADLINE_MAX);
  }

  function renderFeed() {
    if (!feedEl) return;
    const q = searchEl?.value.trim().toLowerCase() ?? "";
    feedEl.replaceChildren();
    feedNodes.length = 0;
    for (const event of feedEvents) {
      if (!eventMatchesFilter(event)) continue;
      const page = event.refId ? pageById.get(event.refId) : null;
      const hay = `${feedRowLabel(event, page)} ${page?.currentSpeaker ?? event.speaker ?? ""}`.toLowerCase();
      if (q && !hay.includes(q)) continue;

      const li = document.createElement("li");
      li.className = "moments-row";
      li.dataset.mediaMs = String(event.mediaMs ?? 0);
      li.dataset.refId = event.refId ?? "";
      const badge = TYPE_LABEL[event.type];
      const speaker = formatSpeaker(page?.currentSpeaker ?? event.speaker ?? "", live);
      const claimLine = event.claim
        ? `<p class="row-claim">${escapeHtml(truncate(event.claim, HOOK_MAX))}</p>`
        : page?.currentClaim
          ? `<p class="row-claim">${escapeHtml(truncate(page.currentClaim, HOOK_MAX))}</p>`
          : "";
      const fact = page?.facts?.[0];
      const factLine = fact
        ? `<p class="row-fact">${escapeHtml(truncate(fact.text, HEADLINE_MAX))}</p>`
        : "";
      const sourceLine =
        fact?.sourceUrl && live
          ? `<a class="row-source" href="${escapeHtml(fact.sourceUrl)}" rel="noopener noreferrer" target="_blank">${escapeHtml(
              sourceDomain(fact.sourceUrl),
            )}</a>`
          : "";
      const label = feedRowLabel(event, page);
      li.innerHTML = `<time>${formatClock(event.mediaMs ?? 0)}</time>${
        badge ? `<span class="badge">${escapeHtml(badge)}</span>` : ""
      }${speaker ? `<span class="row-speaker">${escapeHtml(speaker)}</span>` : ""}<span class="row-label">${escapeHtml(
        label,
      )}</span>${claimLine}${factLine}${sourceLine}`;
      const key = feedEventKey(event);
      if (!seenFeedKeys.has(key)) {
        seenFeedKeys.add(key);
        if (live) li.dataset.animate = "enter";
      }
      if (live && event.refId && event.refId === selectedId) {
        li.dataset.flash = "true";
        window.setTimeout(() => {
          delete li.dataset.flash;
        }, 520);
      }
      li.tabIndex = 0;
      li.addEventListener("click", () => selectPage(event.refId, false));
      li.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectPage(event.refId, false);
        }
      });
      feedEl.appendChild(li);
      feedNodes.push(li);
    }
  }

  function slideFactsHtml(page, pageId, prevFactCount) {
    const factsList = page.facts ?? [];
    const facts = factsList.map((fact, i) => {
      const animateAttrs =
        live && i >= prevFactCount ? ` data-animate="enter" style="--stagger:${i - prevFactCount}"` : "";
      return `<li class="fact-card"${animateAttrs}>
        <div class="fact-card__head">
          <span class="fact-card__index" aria-hidden="true">${i + 1}</span>
        </div>
        <p class="fact-card__text">${escapeHtml(fact.text)}</p>
        <a class="fact-card__source" href="${escapeHtml(fact.sourceUrl)}" rel="noopener noreferrer" target="_blank">Source</a>
      </li>`;
    });
    const skipped = live && Boolean(skippedClaimEventForPage(page));
    if (facts.length) {
      return `<ol class="facts-list" aria-label="Cited facts">${facts.join("")}</ol>`;
    }
    if (live) {
      return skipped ? skippedHeroCopy(page) : EMPTY_HERO_LIVE_NO_FACTS;
    }
    return `<p class="muted">No cited facts on this moment yet.</p>`;
  }

  function buildSlideFrameHtml(page, prevFactCount = 0) {
    const pageId = page?.id;
    const factsBlock = slideFactsHtml(page, pageId, prevFactCount);
    const hook = spokenHook(page);
    const hookBlock = hook ? `<p class="spoken-hook">"${escapeHtml(hook)}"</p>` : "";
    const speakerLabel = formatSpeaker(page.currentSpeaker, live);
    const speakerLine = speakerLabel
      ? `<p class="speaker">${escapeHtml(speakerLabel)} · ${formatClock(page.createdAtMs)}</p>`
      : `<p class="speaker">${formatClock(page.createdAtMs)}</p>`;
  const title = insightHeadline(page, live);
    return `
    ${speakerLine}
    <h3 class="topic-slide__title">${escapeHtml(title)}</h3>
    ${factsBlock}
    ${hookBlock}
  `;
  }

  function clearDeckEmpty() {
    if (!detailEl) return;
    const empty = detailEl.querySelector(".insight-deck__empty");
    if (empty) empty.remove();
  }

  function showDeckEmpty() {
    if (!detailEl || !live) return;
    if (detailEl.querySelector(".topic-slide")) return;
    if (!detailEl.querySelector(".insight-deck__empty")) {
      detailEl.innerHTML = EMPTY_HERO.replace(
        'class="muted"',
        'class="muted insight-deck__empty"',
      );
    }
  }

  function upsertSlide(page, { isNew = false } = {}) {
    if (!detailEl || !page?.id) return;
    clearDeckEmpty();
    const pageId = page.id;
    const prevFactCount = factCountsByPage.get(pageId) ?? 0;
    const factsList = page.facts ?? [];
    factCountsByPage.set(pageId, factsList.length);
    let slide = detailEl.querySelector(`.topic-slide[data-page-id="${CSS.escape(pageId)}"]`);
    if (!slide) {
      slide = document.createElement("article");
      slide.className = "topic-slide";
      slide.dataset.pageId = pageId;
      detailEl.appendChild(slide);
      isNew = true;
    }
    const skipped = live && Boolean(skippedClaimEventForPage(page));
    slide.classList.toggle("insight-hero--skipped", skipped);
    const frame = document.createElement("div");
    frame.className = "topic-slide__frame";
    frame.innerHTML = buildSlideFrameHtml(page, isNew ? 0 : prevFactCount);
    slide.replaceChildren(frame);
    if (isNew) {
      slide.dataset.animate = "enter";
      markEnterAnimation(slide);
    }
    if (live) {
      for (const card of slide.querySelectorAll(".fact-card[data-animate='enter']")) {
        markEnterAnimation(card);
      }
    }
  }

  function syncDeckClasses() {
    if (!detailEl || !live) return;
    const idx = selectedId ? pageOrder.indexOf(selectedId) : -1;
    for (const id of pageOrder) {
      const slide = detailEl.querySelector(`.topic-slide[data-page-id="${CSS.escape(id)}"]`);
      if (!slide) continue;
      const slideIdx = pageOrder.indexOf(id);
      slide.classList.toggle("is-active", id === selectedId);
      slide.classList.toggle("is-prior", idx >= 0 && slideIdx < idx);
      slide.classList.remove("is-building");
      if (id === selectedId) {
        const page = pageById.get(id);
        const hasFacts = (page?.facts?.length ?? 0) > 0;
        const skipped = Boolean(skippedClaimEventForPage(page));
        if (page && !hasFacts && !skipped) slide.classList.add("is-building");
      }
    }
    const active = detailEl.querySelector(".topic-slide.is-active");
    if (active) {
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      active.scrollIntoView({
        inline: "center",
        block: "nearest",
        behavior: reduced ? "auto" : "smooth",
      });
    }
  }

  function renderInsightHero(page) {
    if (!detailEl) return;
    if (!page) {
      lastHeroPageId = null;
      detailEl.classList.remove("insight-hero--skipped");
      delete detailEl.dataset.animate;
      detailEl.innerHTML = EMPTY_HERO;
      return;
    }
    const pageId = page.id;
    const heroEnter = live && pageId && pageId !== lastHeroPageId;
    if (pageId) lastHeroPageId = pageId;
    const prevFactCount = factCountsByPage.get(pageId) ?? 0;
    const factsList = page.facts ?? [];
    factCountsByPage.set(pageId, factsList.length);
    const facts = factsList.map(
      (fact, i) => {
        const animateAttrs =
          live && i >= prevFactCount
            ? ` data-animate="enter" style="--stagger:${i - prevFactCount}"`
            : "";
        return `<li class="fact-card"${animateAttrs}>
        <div class="fact-card__head">
          <span class="fact-card__index" aria-hidden="true">${i + 1}</span>
        </div>
        <p class="fact-card__text">${escapeHtml(fact.text)}</p>
        <a class="fact-card__source" href="${escapeHtml(fact.sourceUrl)}" rel="noopener noreferrer" target="_blank">Source</a>
      </li>`;
      },
    );
    const skipped = live && Boolean(skippedClaimEventForPage(page));
    detailEl.classList.toggle("insight-hero--skipped", skipped);
    const factsBlock = facts.length
      ? `<ol class="facts-list" aria-label="Cited facts">${facts.join("")}</ol>`
      : live
        ? skipped
          ? skippedHeroCopy(page)
          : EMPTY_HERO_LIVE_NO_FACTS
        : `<p class="muted">No cited facts on this moment yet.</p>`;

    const claims = (page.claims ?? [])
      .slice(0, 12)
      .map(
        (item) =>
          `<li><time>${formatClock(item.startMs)}</time> ${
            (() => {
              const who = formatSpeaker(item.speaker, live);
              return who ? `<strong>${escapeHtml(who)}:</strong> ` : "";
            })()
          }${escapeHtml(item.text)}</li>`,
      )
      .join("");

    const transcriptBlock = claims
      ? `<details class="transcript-disclosure"><summary>What was said</summary><ul>${claims}</ul></details>`
      : "";

    const hook = spokenHook(page);
    const hookBlock = hook ? `<p class="spoken-hook">"${escapeHtml(hook)}"</p>` : "";

    const presentBlock = live
      ? ""
      : `<a class="btn-primary present-link" href="deck.html#${encodeURIComponent(page.id)}">Present this topic</a>`;

    const speakerLabel = formatSpeaker(page.currentSpeaker, live);
    const speakerLine = speakerLabel
      ? `<p class="speaker">${escapeHtml(speakerLabel)} · ${formatClock(page.createdAtMs)}</p>`
      : `<p class="speaker">${formatClock(page.createdAtMs)}</p>`;

    detailEl.innerHTML = `
    ${speakerLine}
    <h3 class="sr-only">${escapeHtml(insightHeadline(page, live))}</h3>
    ${factsBlock}
    ${hookBlock}
    ${transcriptBlock}
    ${presentBlock}
  `;
    if (heroEnter) markEnterAnimation(detailEl);
    if (live) {
      for (const card of detailEl.querySelectorAll(".fact-card[data-animate='enter']")) {
        markEnterAnimation(card);
      }
    }
  }

  function updateCarouselChrome() {
    const idx = pageOrder.indexOf(selectedId);
    if (idx < 0) {
      if (carouselCount) carouselCount.textContent = "—";
      if (btnPrev) btnPrev.disabled = true;
      if (btnNext) btnNext.disabled = true;
      return;
    }
    if (carouselCount) carouselCount.textContent = `${idx + 1} of ${pageOrder.length}`;
    if (btnPrev) btnPrev.disabled = idx <= 0;
    if (btnNext) btnNext.disabled = idx >= pageOrder.length - 1;
    const page = pageById.get(selectedId);
    const at = formatClock(page?.createdAtMs ?? 0);
    if (momentsPeek) momentsPeek.textContent = `${pageOrder.length} moments · now at ${at}`;
  }

  function selectPage(pageId, writeHash = true) {
    if (!pageId || !pageById.has(pageId)) return;
    selectedId = pageId;
    const page = pageById.get(pageId);
    if (live) {
      upsertSlide(page);
      syncDeckClasses();
    } else {
      renderInsightHero(page);
    }
    for (const node of feedNodes) {
      node.classList.toggle("hot", node.dataset.refId === pageId);
    }
    if (writeHash) history.replaceState(null, "", `#${pageId}`);
    updateCarouselChrome();
  }

  function moveTopic(delta) {
    const idx = pageOrder.indexOf(selectedId);
    if (idx < 0) return;
    const next = pageOrder[idx + delta];
    if (next) selectPage(next, true);
  }

  function initMomentsPanel() {
    if (live) {
      setMomentsOpen(false);
      if (momentsPanel) momentsPanel.hidden = true;
      return;
    }
    const desktop = window.matchMedia("(min-width: 821px)").matches;
    let stored = false;
    try {
      stored = sessionStorage.getItem(SHEET_KEY) === "1";
    } catch {
      stored = false;
    }
    setMomentsOpen(desktop || stored);
  }

  function revealWorkspace() {
    if (ready) return;
    ready = true;
    if (workspaceEl) workspaceEl.hidden = false;
    renderFeed();
    initMomentsPanel();
    if (!selectedId && pages.length === 0 && detailEl) {
      if (live) showDeckEmpty();
      else detailEl.innerHTML = EMPTY_HERO;
    }
    updateCarouselChrome();
  }

  function replaceSession(nextPages, nextTimeline) {
    pages = nextPages;
    timeline = nextTimeline;
    pageById = new Map(pages.map((page) => [page.id, page]));
    pageOrder = pages.map((p) => p.id);
    feedEvents = timeline.filter((event) => FEED_TYPES.has(event.type));
    createdAt.clear();
    for (const event of timeline) {
      if (event.type === "page-created" && event.refId && !createdAt.has(event.refId)) {
        createdAt.set(event.refId, event.mediaMs ?? 0);
      }
    }
    renderFeed();
  }

  function applySnapshot(snapshot) {
    lastSnapshot = snapshot;
    replaceSession(snapshot.pages ?? [], snapshot.timeline ?? []);
    const newest = [...(snapshot.timeline ?? [])]
      .reverse()
      .find((event) => event.type === "page-created" || event.type === "page-updated");
    revealWorkspace();
    if (live) {
      for (const page of pages) {
        const isNew = newest?.refId === page.id && newest?.type === "page-created";
        upsertSlide(page, { isNew });
      }
    }
    if (newest?.refId) {
      selectPage(newest.refId, false);
    } else if (pages.length === 0) {
      selectedId = null;
      if (live) showDeckEmpty();
      else renderInsightHero(null);
      updateCarouselChrome();
    } else if (live) {
      syncDeckClasses();
    }
    if (researchNote) {
      const lookups = snapshot.researchRequests ?? 0;
      const pagesWithFacts = (snapshot.pages ?? []).filter((p) => (p.facts?.length ?? 0) > 0).length;
      const skipped = (snapshot.timeline ?? []).some((e) => e.type === "research-no-relevant-hit");
      if (lookups > 0 && pagesWithFacts === 0 && skipped) {
        researchNote.textContent = "No on-topic source found";
      } else {
        researchNote.textContent = `Wikipedia · ${lookups} lookup${lookups === 1 ? "" : "s"}`;
      }
    }
    if (sessionMeta) {
      const n = snapshot.pages?.length ?? 0;
      sessionMeta.textContent =
        n > 0 ? `${n} insight${n === 1 ? "" : "s"} so far · live` : "Live · insights appear as you speak";
    }
  }

  function getLastSnapshot() {
    return lastSnapshot;
  }

  if (searchEl) searchEl.addEventListener("input", () => renderFeed());

  for (const chip of document.querySelectorAll("[data-filter]")) {
    chip.addEventListener("click", () => {
      filter = chip.dataset.filter ?? "all";
      for (const other of document.querySelectorAll("[data-filter]")) {
        other.classList.toggle("is-on", other === chip);
      }
      renderFeed();
      if (selectedId) selectPage(selectedId, false);
    });
  }

  const toggleMoments = () => setMomentsOpen(!momentsOpen);
  btnBrowse?.addEventListener("click", toggleMoments);
  btnTimeline?.addEventListener("click", toggleMoments);
  btnCloseMoments?.addEventListener("click", () => setMomentsOpen(false));
  btnPrev?.addEventListener("click", () => moveTopic(-1));
  btnNext?.addEventListener("click", () => moveTopic(1));

  window.matchMedia("(max-width: 820px)").addEventListener("change", () => {
    if (!ready) return;
    if (window.matchMedia("(max-width: 820px)").matches && !momentsOpen && momentsPanel) {
      momentsPanel.hidden = true;
    } else if (momentsPanel && window.matchMedia("(min-width: 821px)").matches) {
      momentsPanel.hidden = false;
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.target !== document.body && event.target !== detailEl) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveTopic(-1);
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      moveTopic(1);
    }
  });

  if (detailEl && live) {
    detailEl.classList.add("insight-deck");
    showDeckEmpty();
  }

  return {
    applySnapshot,
    getLastSnapshot,
    revealWorkspace,
    selectPage,
    moveTopic,
  };
}