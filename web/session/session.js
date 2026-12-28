import { mountAccountChip } from "../account-chip.js";
import { loadPreloadedSession } from "./ingest.js";
import { enrichPagePresentation, enqueuePageEnrichment } from "./topic-presentation.js";
import { bindSlideInteractions, renderSlideFrameHtml, slideTitleForPage } from "./slide-layouts.js";
import { mountTranscriptPanel } from "./transcript-panel.js";

// Public demo: signed-out visitors can open it. Account chip is optional.
await mountAccountChip({
  apiConfigPath: "../../app/api-config.json",
  signInPath: "../../app/index.html",
  sessionsHref: "../../sessions/",
});

const STAGES = [
  { label: "Receiving audio" },
  { label: "Transcribing" },
  { label: "Building slides" },
];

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

const SEEN_KEY = "cntxt_seen_processing_v1";
const SHEET_KEY = "cntxt_moments_open_v1";
const HOOK_MAX = 120;
const HEADLINE_MAX = 56;

const audio = document.getElementById("audio");
const feedEl = document.getElementById("feed");
const detailEl = document.getElementById("topic-detail");
const sessionTitle = document.getElementById("session-title");
const sessionMeta = document.getElementById("session-meta");
const debugStrip = document.getElementById("debug-strip");
const stepsEl = document.getElementById("steps");
const processStatus = document.getElementById("process-status");
const processingEl = document.getElementById("processing");
const workspaceEl = document.getElementById("workspace");
const transportEl = document.getElementById("transport");
const searchEl = document.getElementById("topic-search");
const carouselCount = document.getElementById("carousel-count");
const momentsPeek = document.getElementById("moments-peek");
const momentsPanel = document.getElementById("moments-panel");
const btnBrowse = document.getElementById("btn-browse");
const btnCloseMoments = document.getElementById("btn-close-moments");
const btnPrev = document.getElementById("btn-prev");
const btnNext = document.getElementById("btn-next");

let session;
let pages;
let timeline;
let meta;
try {
  ({ session, pages, timeline, meta } = await loadPreloadedSession());
} catch (err) {
  const message = err instanceof Error ? err.message : "Could not load this demo.";
  const banner = document.createElement("div");
  banner.className = "status-banner is-bad";
  banner.setAttribute("role", "alert");
  banner.textContent = message;
  document.body.prepend(banner);
  throw err;
}

const pageById = new Map(pages.map((page) => [page.id, page]));
const pageOrder = pages.map((p) => p.id);
const createdAt = new Map();
for (const event of timeline) {
  if (event.type === "page-created" && event.refId && !createdAt.has(event.refId)) {
    createdAt.set(event.refId, event.mediaMs ?? 0);
  }
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sourcePublication(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    if (host === "wikipedia.org" || host.endsWith(".wikipedia.org")) return "Wikipedia";
    if (host === "wikimedia.org" || host.endsWith(".wikimedia.org")) return "Wikimedia Commons";
    if (host === "fec.gov" || host.endsWith(".fec.gov")) return "Federal Election Commission";
    return host;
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
  const value = Number(ms);
  if (!Number.isFinite(value)) return "";
  const total = Math.max(0, Math.floor(value / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function durationLabel(ms) {
  const total = Math.round(Number(ms) / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes} min ${String(seconds).padStart(2, "0")} sec`;
}

function insightHeadline(page) {
  if (!page) return "Moment";
  return slideTitleForPage(page);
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

function displaySpeaker(speaker) {
  const raw = String(speaker ?? "").trim();
  if (!raw || /^unknown speaker$/i.test(raw) || raw === "Speaker 0" || raw === "0") return "";
  return raw;
}

function spokenHook(page) {
  if (hookRedundantWithFact(page)) return "";
  return truncate(page?.currentClaim ?? "", HOOK_MAX);
}

const isBakedDemo =
  session.ingest?.kind === "preloaded" || Boolean(meta?.bakedAt);

const title = session.ingest.title || "CNTXT session";
sessionTitle.textContent = title;
document.title = `CNTXT | ${title}`;
sessionMeta.textContent = `${durationLabel(session.ingest.durationMs)} · ${pages.length} topic${pages.length === 1 ? "" : "s"}`;

if (new URLSearchParams(location.search).has("debug")) {
  debugStrip.hidden = false;
  debugStrip.textContent = `${meta.pagesCreated} pages · ${meta.uniqueClaims} claims · research: ${meta.researcher}`;
}

const feedEvents = timeline.filter((event) => FEED_TYPES.has(event.type));
let filter = "all";
let selectedId = null;
const feedNodes = [];
let momentsOpen = false;

function setMomentsOpen(open) {
  momentsOpen = open;
  workspaceEl.classList.toggle("moments-open", open);
  btnBrowse.setAttribute("aria-expanded", String(open));
  momentsPanel.hidden = !open;
  try {
    sessionStorage.setItem(SHEET_KEY, open ? "1" : "0");
  } catch {
    /* ignore */
  }
  syncBrowse();
}

function eventMatchesFilter(event) {
  return filter === "all" || event.type === filter;
}

function feedRowLabel(event, page) {
  if (page) return insightHeadline(page);
  if (event.claim) {
    const who = displaySpeaker(event.speaker) ? `${displaySpeaker(event.speaker)}: ` : "";
    return `${who}${event.claim}`;
  }
  return event.detail || "Topic";
}

function repeatedHeadline(label, counts) {
  return (counts.get(label) ?? 0) > 1;
}

function renderFeed() {
  const q = searchEl.value.trim().toLowerCase();
  feedEl.replaceChildren();
  feedNodes.length = 0;
  const headlineCounts = new Map();
  for (const page of pages) {
    const label = insightHeadline(page);
    headlineCounts.set(label, (headlineCounts.get(label) ?? 0) + 1);
  }
  const seenPages = new Set();
  for (const event of feedEvents) {
    if (!eventMatchesFilter(event)) continue;
    const ownerId = event.refId && pageById.has(event.refId)
      ? event.refId
      : pages.find((topic) => (topic.claimIds ?? []).includes(event.refId))?.id;
    const page = ownerId ? pageById.get(ownerId) : null;
    // One topic can be created and updated many times. Show each topic once.
    if (page?.id) {
      if (seenPages.has(page.id)) continue;
      seenPages.add(page.id);
    }
    const speaker = displaySpeaker(page?.currentSpeaker ?? event.speaker ?? "");
    const headline = feedRowLabel(event, page);
    const claim = String(page?.currentClaim ?? "").trim();
    const label =
      page && repeatedHeadline(headline, headlineCounts) && claim && claim !== headline
        ? `${headline}: ${claim}`
        : headline;
    const hay = `${label} ${speaker}`.toLowerCase();
    if (q && !hay.includes(q)) continue;

    const li = document.createElement("li");
    li.className = "moments-row";
    li.dataset.mediaMs = String(event.mediaMs ?? 0);
    li.dataset.refId = event.refId ?? "";
    const badge = TYPE_LABEL[event.type];
    li.innerHTML = `<time>${formatClock(event.mediaMs ?? 0)}</time>${
      badge ? `<span class="badge">${escapeHtml(badge)}</span>` : ""
    }${speaker ? `<span class="row-speaker">${escapeHtml(speaker)}</span>` : ""}<span class="row-label">${escapeHtml(
      label,
    )}</span>`;
    li.tabIndex = 0;
    li.addEventListener("click", () => openMoment(event.refId, event.mediaMs ?? 0));
    li.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openMoment(event.refId, event.mediaMs ?? 0);
      }
    });
    feedEl.appendChild(li);
    feedNodes.push(li);
  }
  if (feedNodes.length === 0) {
    for (const page of pages) {
      const headline = insightHeadline(page);
      const claim = String(page.currentClaim ?? "").trim();
      const label =
        repeatedHeadline(headline, headlineCounts) && claim && claim !== headline
          ? `${headline}: ${claim}`
          : headline;
      if (q && !label.toLowerCase().includes(q)) continue;
      const li = document.createElement("li");
      li.className = "moments-row";
      li.dataset.refId = page.id;
      li.innerHTML = `<span class="row-label">${escapeHtml(label)}</span>`;
      li.tabIndex = 0;
      li.addEventListener("click", () => selectPage(page.id, false));
      li.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectPage(page.id, false);
        }
      });
      feedEl.appendChild(li);
      feedNodes.push(li);
    }
  }
}

function renderInsightHero(page) {
  const speaker = displaySpeaker(page.currentSpeaker);
  detailEl.innerHTML = `
    <article class="topic-slide is-active" data-page-id="${escapeHtml(page.id)}">
      ${renderSlideFrameHtml(page, {
        title: insightHeadline(page),
        eyebrow: [speaker, formatClock(page.createdAtMs)].filter(Boolean).join(" · "),
        hook: spokenHook(page),
        keyFact: page.facts?.[0]?.text ?? "",
        imageLoading: page.presentation?.imageStatus === "loading",
      })}
    </article>
  `;
  bindSlideInteractions(detailEl, {
    onBrokenImage(url) {
      const broken = new Set(page.presentation?.brokenImages ?? []);
      broken.add(url);
      page.presentation = { ...(page.presentation ?? {}), brokenImages: [...broken] };
      renderInsightHero(page);
    },
  });
}

function updateCarouselChrome() {
  const idx = pageOrder.indexOf(selectedId);
  if (idx < 0) {
    carouselCount.textContent = "0 of 0";
    btnPrev.disabled = true;
    btnNext.disabled = true;
    return;
  }
  carouselCount.textContent = `Slide ${idx + 1} of ${pageOrder.length}`;
  btnPrev.disabled = idx <= 0;
  btnNext.disabled = idx >= pageOrder.length - 1;
  const count = `${pageOrder.length} topic${pageOrder.length === 1 ? "" : "s"}`;
  momentsPeek.textContent = count;
}

function pageIdForRef(refId, mediaMs) {
  if (refId && pageById.has(refId)) return refId;
  if (refId) {
    const owner = pages.find((page) => (page.claimIds ?? []).includes(refId));
    if (owner) return owner.id;
  }
  let chosen = null;
  let chosenMs = -1;
  for (const page of pages) {
    const at = createdAt.get(page.id) ?? page.createdAtMs ?? -1;
    if (at >= 0 && at <= mediaMs && at >= chosenMs) {
      chosen = page.id;
      chosenMs = at;
    }
  }
  return chosen ?? pageOrder[0] ?? null;
}

function selectPage(pageId, seekAudio, mediaMs) {
  const at = Number.isFinite(mediaMs) ? mediaMs : (createdAt.get(pageId) ?? 0);
  const resolved = pageIdForRef(pageId, at);
  if (!resolved || !pageById.has(resolved)) return;
  pageId = resolved;
  selectedId = pageId;
  const page = pageById.get(pageId);
  renderInsightHero(page);

  let hotNode = null;
  for (const node of feedNodes) {
    const nodeAt = Number(node.dataset.mediaMs);
    const nodePage = pageIdForRef(node.dataset.refId, nodeAt);
    node.classList.remove("hot");
    if (nodePage !== pageId) continue;
    if (Number.isFinite(mediaMs) && nodeAt !== at) continue;
    if (!hotNode || nodeAt >= Number(hotNode.dataset.mediaMs)) hotNode = node;
  }
  if (!hotNode) {
    for (const node of feedNodes) {
      if (pageIdForRef(node.dataset.refId, Number(node.dataset.mediaMs)) === pageId) hotNode = node;
    }
  }
  hotNode?.classList.add("hot");
  if (seekAudio && audio && createdAt.has(pageId)) {
    audio.currentTime = createdAt.get(pageId) / 1000;
  }
  history.replaceState(null, "", `#${pageId}`);
  updateCarouselChrome();
}

function openMoment(refId, mediaMs) {
  selectPage(refId, false, mediaMs);
  if (audio) audio.currentTime = mediaMs / 1000;
}

function moveTopic(delta) {
  const idx = pageOrder.indexOf(selectedId);
  if (idx < 0) return;
  const next = pageOrder[idx + delta];
  if (next) selectPage(next, true);
}

for (const chip of document.querySelectorAll("[data-filter]")) {
  chip.addEventListener("click", () => {
    filter = chip.dataset.filter;
    for (const other of document.querySelectorAll("[data-filter]")) {
      other.classList.toggle("is-on", other === chip);
    }
    renderFeed();
    if (selectedId) selectPage(selectedId, false);
  });
}

searchEl.addEventListener("input", () => renderFeed());

btnBrowse.addEventListener("click", () => setMomentsOpen(!momentsOpen));
function syncBrowse() {
  const desktop = window.matchMedia("(min-width: 821px)").matches;
  btnBrowse.hidden = desktop && momentsOpen;
}
syncBrowse();
window.matchMedia("(min-width: 821px)").addEventListener("change", syncBrowse);
btnCloseMoments.addEventListener("click", () => setMomentsOpen(false));
btnPrev.addEventListener("click", () => moveTopic(-1));
btnNext.addEventListener("click", () => moveTopic(1));

function highlightByAudio(ms) {
  let hottest = null;
  for (const li of feedNodes) {
    const at = Number(li.dataset.mediaMs);
    if (at <= ms && (!hottest || at >= Number(hottest.dataset.mediaMs))) hottest = li;
  }
  for (const li of feedNodes) li.classList.toggle("hot", li === hottest);
  const pageId = hottest ? pageIdForRef(hottest.dataset.refId, Number(hottest.dataset.mediaMs)) : null;
  if (pageId && pageId !== selectedId) {
    selectPage(pageId, false, Number(hottest.dataset.mediaMs));
  }
}

audio.addEventListener("timeupdate", () => highlightByAudio(audio.currentTime * 1000));
audio.addEventListener("seeked", () => highlightByAudio(audio.currentTime * 1000));

const playBtn = document.getElementById("btn-play");
const seekEl = document.getElementById("player-seek");
const timeEl = document.getElementById("player-time");

function syncPlayer() {
  if (!playBtn || !seekEl || !timeEl || !audio) return;
  const known = Number(session?.ingest?.durationMs ?? 0) / 1000;
  const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : known;
  const current = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
  playBtn.textContent = audio.paused ? "Play" : "Pause";
  playBtn.setAttribute("aria-label", audio.paused ? "Play demo audio" : "Pause demo audio");
  seekEl.max = String(Math.max(1, Math.round(duration * 10)));
  seekEl.value = String(Math.round(current * 10));
  timeEl.textContent = `${formatClock(current * 1000)} / ${formatClock(duration * 1000)}`;
}

playBtn?.addEventListener("click", () => {
  if (!audio) return;
  if (audio.paused) void audio.play();
  else audio.pause();
});
seekEl?.addEventListener("input", () => {
  if (!audio || !seekEl) return;
  audio.currentTime = Number(seekEl.value) / 10;
  highlightByAudio(audio.currentTime * 1000);
  syncPlayer();
});
audio?.addEventListener("play", syncPlayer);
audio?.addEventListener("pause", syncPlayer);
audio?.addEventListener("loadedmetadata", syncPlayer);
audio?.addEventListener("timeupdate", syncPlayer);
syncPlayer();

document.addEventListener("keydown", (event) => {
  const target = event.target;
  if (target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable='true']")) return;
  const stage = document.getElementById("insight-stage");
  if (!stage || !(target === document.body || stage.contains(target))) return;
  if (event.code === "Space" && target === document.body) {
    event.preventDefault();
    if (audio.paused) audio.play();
    else audio.pause();
    return;
  }
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    moveTopic(-1);
  }
  if (event.key === "ArrowRight") {
    event.preventDefault();
    moveTopic(1);
  }
});

let touchStartX = 0;
detailEl.addEventListener("touchstart", (event) => {
  touchStartX = event.changedTouches[0]?.clientX ?? 0;
}, { passive: true });
detailEl.addEventListener("touchend", (event) => {
  const delta = (event.changedTouches[0]?.clientX ?? 0) - touchStartX;
  if (Math.abs(delta) < 52) return;
  moveTopic(delta > 0 ? -1 : 1);
}, { passive: true });

for (const page of pages) {
  if (!(page.facts?.length > 0) || page.presentation?.images?.length || page.presentation?.heroImageUrl) continue;
  enqueuePageEnrichment(page.id, async (signal) => {
    page.presentation = await enrichPagePresentation(page, { signal });
    if (page.id === selectedId) renderInsightHero(page);
    if (page.presentation?.imageStatus === "retry") {
      window.setTimeout(() => {
        enqueuePageEnrichment(`${page.id}-retry`, async (retrySignal) => {
          page.presentation = await enrichPagePresentation(page, { signal: retrySignal });
          if (page.id === selectedId) renderInsightHero(page);
        }).catch(() => {});
      }, 1200);
    }
  }).catch(() => {});
}

function renderSteps(activeIndex) {
  stepsEl.replaceChildren();
  STAGES.forEach((stage, index) => {
    const li = document.createElement("li");
    li.textContent = stage.label;
    if (index === activeIndex) li.classList.add("is-on");
    if (index < activeIndex) li.classList.add("is-done");
    stepsEl.appendChild(li);
  });
}

let ready = false;

function initMomentsPanel() {
  const desktop = window.matchMedia("(min-width: 821px)").matches;
  let stored = false;
  try {
    stored = sessionStorage.getItem(SHEET_KEY) === "1";
  } catch {
    stored = false;
  }
  setMomentsOpen(stored);
}

function showReady() {
  if (ready) return;
  ready = true;
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    /* ignore */
  }
  processingEl.classList.add("is-done");
  processingEl.setAttribute("aria-hidden", "true");
  workspaceEl.hidden = false;
  transportEl.hidden = false;
  renderFeed();
  initMomentsPanel();
  syncBrowse();
  const fromHash = decodeURIComponent(location.hash.replace(/^#/, ""));
  const firstPage = pages[0]?.id;
  selectPage(pageById.has(fromHash) ? fromHash : firstPage, false);
  processStatus.textContent = `${pages.length} slides ready`;
}

async function runProcessing() {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let seen = false;
  try {
    seen = localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    seen = false;
  }
  const skip =
    new URLSearchParams(location.search).has("ready") ||
    reduce ||
    seen ||
    isBakedDemo;

  if (skip) {
    renderSteps(STAGES.length);
    showReady();
    return;
  }

  renderSteps(0);
  let skipped = false;
  document.getElementById("btn-skip").addEventListener("click", () => {
    skipped = true;
    showReady();
  });

  for (let i = 0; i < STAGES.length; i += 1) {
    if (skipped) return;
    renderSteps(i);
    processStatus.textContent = `${STAGES[i].label}…`;
    await new Promise((resolve) => setTimeout(resolve, 420));
  }
  if (!skipped) {
    renderSteps(STAGES.length);
    showReady();
  }
}

function demoTranscriptLines() {
  const rows = [];
  for (const page of pages) {
    for (const claim of page.claims ?? []) {
      const text = String(claim.text ?? "").trim();
      if (text) rows.push({ id: claim.id, text, ms: Number(claim.startMs ?? 0) });
    }
  }
  rows.sort((a, b) => a.ms - b.ms);
  const seen = new Set();
  const lines = [];
  for (const row of rows) {
    const id = row.id || `${row.ms}:${row.text}`;
    if (seen.has(id)) continue;
    seen.add(id);
    lines.push(row.text);
  }
  return lines;
}

mountTranscriptPanel({
  trigger: document.getElementById("btn-transcript"),
  mode: "saved",
  lines: demoTranscriptLines(),
});

window.matchMedia("(max-width: 820px)").addEventListener("change", () => {
  if (!ready) return;
  momentsPanel.hidden = !momentsOpen;
});

await runProcessing();