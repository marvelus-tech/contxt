/** Insight carousel, moments sheet, and hero. Shared by live record and baked sessions. */

import {
  isMeaningfulFactText,
  pickBestCitationSentence,
} from "./snippet-text.js";
import {
  bindSlideInteractions,
  pageIdFromSlideId,
  renderSlideFrameHtml,
  slidePartsForPage,
  slideTitleForPage,
} from "./slide-layouts.js";

const FEED_TYPES = new Set([
  "page-created",
  "page-updated",
  "claim-not-checkable",
  "duplicate-merged",
  "research-no-relevant-hit",
  "research-skipped-empty-query",
]);

const TYPE_LABEL = {
  "page-updated": "Updated",
  "claim-not-checkable": "Skipped",
  "duplicate-merged": "Merged",
  "research-no-relevant-hit": "No match",
  "research-skipped-empty-query": "No query",
};

const SHEET_KEY = "cntxt_moments_open_v1";
const HOOK_MAX = 120;
const HEADLINE_MAX = 56;

const EMPTY_HERO =
  '<p class="muted">Speak naturally. Cited context appears here as you talk.</p>';

const EMPTY_HERO_LIVE_NO_FACTS =
  '<p class="muted">No cited facts on this topic yet. Keep talking and relevant context will appear here.</p>';

const EMPTY_HERO_SKIPPED =
  '<p class="muted">No relevant context for that line yet. Try a specific name, date, or detail.</p>';

const EMPTY_HERO_WAITING =
  '<p class="muted insight-deck__empty">Finish the sentence (name, date, or number).</p>';

const FEED_SKIP_TYPES = new Set([
  "claim-not-checkable",
  "research-no-relevant-hit",
  "research-skipped-empty-query",
]);

function latestTimelineEvent(timeline, types) {
  const want = new Set(types);
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    const event = timeline[i];
    if (want.has(event.type)) return event;
  }
  return null;
}

/** @param {{ pages?: unknown[], timeline?: { type: string, mediaMs?: number, detail?: string, message?: string }[] } | null | undefined} snapshot */
export function deriveLiveStatus(snapshot, ctx = {}) {
  const isLive = Boolean(ctx.isLive);
  if (!isLive) return { state: "idle" };

  const pages = snapshot?.pages ?? [];
  const timeline = snapshot?.timeline ?? [];
  const partial = String(ctx.partialText ?? "").trim();
  const withFacts = pages.filter((p) => (p.facts?.length ?? 0) > 0);
  if (withFacts.length > 0) return { state: "insight" };

  const skipped = latestTimelineEvent(timeline, ["claim-not-checkable"]);
  const noMatch = latestTimelineEvent(timeline, [
    "research-no-relevant-hit",
    "research-skipped-empty-query",
  ]);
  const skippedMs = skipped?.mediaMs ?? -1;
  const noMatchMs = noMatch?.mediaMs ?? -1;

  if (skipped && skippedMs >= noMatchMs) {
    return { state: "skipped", detail: String(skipped.detail ?? skipped.message ?? "").trim() };
  }
  if (noMatch) return { state: "noMatch" };
  if (partial) return { state: "hearing", partial };

  const lastEvent = timeline.length ? timeline[timeline.length - 1] : null;
  if (!partial && lastEvent?.type === "topic-grouped") {
  const pageEvent = [...timeline]
      .reverse()
      .find((e) => e.type === "page-created" || e.type === "page-updated");
    const topicMs = lastEvent.mediaMs ?? 0;
    const pageMs = pageEvent?.mediaMs ?? -1;
    if (pageMs < topicMs) return { state: "researching" };
  }
  const pendingFacts = pages.find((p) => !(p.facts?.length ?? 0));
  if (!partial && pendingFacts && lastEvent?.type !== "claim-not-checkable") {
    return { state: "researching" };
  }

  const feedish = timeline.some((e) => FEED_TYPES.has(e.type));
  if (pages.length === 0 && !feedish && !partial) return { state: "waitingSentence" };
  return { state: "waitingSentence" };
}

function deckEmptyHtml(status) {
  const wrap = (inner) => inner.replace('class="muted"', 'class="muted insight-deck__empty"');
  switch (status.state) {
    case "hearing": {
      const quote = escapeHtml(truncate(status.partial ?? "", HOOK_MAX));
      return `<p class="muted insight-deck__empty">Hearing you…</p>${
        quote ? `<p class="muted insight-deck__partial">${quote}</p>` : ""
      }`;
    }
    case "researching":
      return '<p class="muted insight-deck__empty">Researching…</p>';
    case "waitingSentence":
      return EMPTY_HERO_WAITING;
    case "skipped": {
      const base = wrap(EMPTY_HERO_SKIPPED);
      if (status.detail && status.detail !== "not checkable") {
        return `${base}<p class="muted skip-reason">${escapeHtml(status.detail)}</p>`;
      }
      return base;
    }
    case "noMatch":
      return wrap(EMPTY_HERO_SKIPPED);
    case "idle":
      return wrap(EMPTY_HERO);
    default:
      return wrap(EMPTY_HERO_LIVE_NO_FACTS);
  }
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sourceDomain(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    if (host === "wikipedia.org" || host.endsWith(".wikipedia.org")) return "Wikipedia";
    if (host === "wikimedia.org" || host.endsWith(".wikimedia.org")) return "Wikimedia Commons";
    if (host === "wikidata.org" || host.endsWith(".wikidata.org")) return "Wikidata";
    if (host === "fec.gov" || host.endsWith(".fec.gov")) return "Federal Election Commission";
    if (host === "knowledge.cntxt.app") return "Your knowledge";
    return host;
  } catch {
    return "Source";
  }
}

function isPrivateKnowledgeCitation(fact) {
  if (fact?.provider === "knowledge" || fact?.private === true) return true;
  const sourceUrl = String(fact?.sourceUrl ?? "").trim();
  try {
    return new URL(sourceUrl).hostname === "knowledge.cntxt.app";
  } catch {
    return false;
  }
}

function factCitationLabel(fact) {
  if (isPrivateKnowledgeCitation(fact)) return "Your knowledge";
  const labeled = String(fact?.citationLabel ?? "").trim();
  if (labeled) return labeled;
  const sourceUrl = String(fact?.sourceUrl ?? "").trim();
  return sourceUrl ? sourceDomain(sourceUrl) : "";
}

function factCitationHref(fact) {
  if (isPrivateKnowledgeCitation(fact)) return "";
  const sourceUrl = String(fact?.sourceUrl ?? "").trim();
  if (!/^https?:\/\//i.test(sourceUrl)) return "";
  try {
    if (new URL(sourceUrl).hostname === "knowledge.cntxt.app") return "";
  } catch {
    return "";
  }
  return sourceUrl;
}

function truncate(text, max) {
  const t = String(text ?? "").trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1).trimEnd()}…`;
}

function factDisplayText(fact) {
  const raw = String(fact?.text ?? "").trim();
  if (!raw) return "";
  const hint = fact?.sourceTitle ?? "";
  let sentence = pickBestCitationSentence(raw, hint);
  if (!isMeaningfulFactText(sentence, hint)) {
    sentence = pickBestCitationSentence(raw);
  }
  if (!isMeaningfulFactText(sentence, hint)) return "";
  const cleaned = sentence
    .replace(/[\u2014\u2013]/g, ", ")
    .replace(/\b(?:accept(?: all)? cookies|we use cookies|skip to (?:main )?content)\b/gi, " ")
    .replace(/\b(?:download our (?:mobile )?app|view all coverages|begin your free online quote|start your bundled quote today to see how much you could save|get a quote|check your claim status|track your home claim)\b[^.!?]*[.!?]?/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const sentences = cleaned.split(/(?<=[.!?])\s+/).filter(Boolean).slice(0, 3);
  const passage = sentences.join(" ");
  return passage.length > 420 ? truncate(passage, 420) : passage;
}

function formatClock(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value)) return "";
  const total = Math.max(0, Math.floor(value / 1000));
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

function insightHeadline(page, liveMode = false, presentationMode = false) {
  if (!page) return "Moment";
  // Match the slide title so a rejected citation cannot rename the topic.
  if (presentationMode || (page.facts?.length ?? 0) > 0) return slideTitleForPage(page);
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
  if (!raw) return "";
  if (liveMode && isPlaceholderSpeaker(speaker)) return "You";
  if (/^unknown speaker$/i.test(raw) || isPlaceholderSpeaker(speaker)) return "";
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
 * @param {{ mode?: 'live' | 'session', presentation?: boolean }} [options]
 */
export function createInsightWorkspace(refs, options = {}) {
  const live = (options.mode ?? "live") === "live";
  const presentationEnabled =
    options.presentation === true ||
    refs.detailEl?.dataset.presentation === "v1" ||
    document.querySelector("#topic-detail")?.dataset.presentation === "v1";
  const showHeroStats = options.showHeroStats !== false;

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
  let topicOrder = [];
  const slideById = new Map();
  const createdAt = new Map();
  let feedEvents = [];
  let filter = "all";
  let selectedId = null;
  const feedNodes = [];
  let momentsOpen = false;
  let ready = false;
  let lastSnapshot = null;
  let livePartialText = "";
  let sessionIsLive = live;
  let recordPhase = "idle";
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

  function syncBrowseAffordance() {
    if (!btnBrowse) return;
    const desktop = window.matchMedia("(min-width: 821px)").matches;
    const railVisible = Boolean(momentsPanel && !momentsPanel.hidden);
    btnBrowse.hidden = live || (desktop && railVisible);
  }

  function syncLiveRail(open) {
    const rail = document.getElementById("record-rail");
    if (!rail) return;
    rail.classList.toggle("is-moments", open);
    document.body.classList.toggle("topics-open", open);
    btnTimeline?.classList.toggle("is-on", true);
    btnTimeline?.setAttribute("aria-selected", "true");
  }

  function setMomentsOpen(open) {
    momentsOpen = open;
    const liveRail = Boolean(document.getElementById("record-rail"));
    workspaceEl?.classList.toggle("moments-open", open && !liveRail);
    btnBrowse?.setAttribute("aria-expanded", String(open));
    btnTimeline?.setAttribute("aria-expanded", String(open));
    syncLiveRail(open);
    if (live) {
      if (momentsPanel) momentsPanel.hidden = !open;
    } else if (momentsPanel) {
      momentsPanel.hidden = !open;
    }
    try {
      sessionStorage.setItem(SHEET_KEY, open ? "1" : "0");
    } catch {
      /* ignore */
    }
    if (live) refreshLiveChrome();
    syncBrowseAffordance();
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
    return truncate(event.detail || "Topic", HEADLINE_MAX);
  }

  function renderFeed() {
    if (!feedEl) return;
    const q = searchEl?.value.trim().toLowerCase() ?? "";
    feedEl.replaceChildren();
    feedNodes.length = 0;
    const seenTopics = new Set();
    const headlineCounts = new Map();
    for (const topic of pages) {
      const headline = insightHeadline(topic, live);
      headlineCounts.set(headline, (headlineCounts.get(headline) ?? 0) + 1);
    }
    const pageHeadlines = pages.map((topic) => insightHeadline(topic, live).toLowerCase());
    for (const event of feedEvents) {
      if (!eventMatchesFilter(event)) continue;
      const ownerId = event.refId && pageById.has(event.refId)
        ? event.refId
        : pages.find((topic) => (topic.claimIds ?? []).includes(event.refId))?.id;
      const page = ownerId ? pageById.get(ownerId) : null;
      // A skipped claim that later became a topic should not list that topic twice.
      if (!page && FEED_SKIP_TYPES.has(event.type)) {
        const claim = String(event.claim ?? "").toLowerCase();
        const covered = pageHeadlines.some((headline) => headline.length > 3 && claim.includes(headline));
        if (covered) continue;
      }
      // One topic can create and update several times. Show it once.
      if (page?.id) {
        if (seenTopics.has(page.id)) continue;
        seenTopics.add(page.id);
      }
      const hay = `${feedRowLabel(event, page)} ${page?.currentClaim ?? ""} ${page?.currentSpeaker ?? event.speaker ?? ""}`.toLowerCase();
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
        ? `<p class="row-fact">${escapeHtml(factDisplayText(fact))}</p>`
        : "";
      const citationHref = fact ? factCitationHref(fact) : "";
      const citationText = fact ? factCitationLabel(fact) : "";
      const sourceLine = citationText
        ? citationHref && live
          ? `<a class="row-source" href="${escapeHtml(citationHref)}" rel="noopener noreferrer" target="_blank">${escapeHtml(
              citationText,
            )}</a>`
          : `<span class="row-source">${escapeHtml(citationText)}</span>`
        : "";
      const headline = feedRowLabel(event, page);
      const claim = String(page?.currentClaim ?? "").trim();
      const label =
        page && (headlineCounts.get(headline) ?? 0) > 1 && claim && claim !== headline
          ? `${headline}: ${claim}`
          : headline;
      const claimAlreadyShown = label !== headline;
      li.innerHTML = `<time>${formatClock(event.mediaMs ?? 0)}</time>${
        badge ? `<span class="badge">${escapeHtml(badge)}</span>` : ""
      }${speaker ? `<span class="row-speaker">${escapeHtml(speaker)}</span>` : ""}<span class="row-label">${escapeHtml(
        label,
      )}</span>${claimAlreadyShown ? "" : claimLine}${factLine}${sourceLine}`;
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
    // Saved snapshots can store topics without a timeline. Still list those topics.
    if (!live && feedNodes.length === 0) {
      for (const page of pages) {
        const headline = insightHeadline(page, live);
        const claim = String(page.currentClaim ?? "").trim();
        const repeats = pages.filter((topic) => insightHeadline(topic, live) === headline).length > 1;
        const label = repeats && claim && claim !== headline ? `${headline}: ${claim}` : headline;
        const hay = `${label} ${page.currentClaim ?? ""}`.toLowerCase();
        if (q && !hay.includes(q)) continue;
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

  function factCardMarkup(fact, i, animateAttrs) {
    const citationHref = factCitationHref(fact);
    const citationText = factCitationLabel(fact);
    const sourceLink = citationText
      ? citationHref
        ? `<a class="fact-card__source source-chip" href="${escapeHtml(citationHref)}" rel="noopener noreferrer" target="_blank">${escapeHtml(
            `Source: ${citationText}`,
          )}</a>`
        : `<span class="fact-card__source source-chip">${escapeHtml(`Source: ${citationText}`)}</span>`
      : "";
    return `<li class="fact-card"${animateAttrs}>
        <div class="fact-card__head">
          <span class="fact-card__index" aria-hidden="true">${i + 1}</span>
        </div>
        <p class="fact-card__text">${escapeHtml(factDisplayText(fact))}</p>
        ${sourceLink}
      </li>`;
  }

  function slideFactsHtml(page, pageId, prevFactCount) {
    const factsList = page.facts ?? [];
    const facts = factsList.map((fact, i) => {
      const animateAttrs =
        live && i >= prevFactCount ? ` data-animate="enter" style="--stagger:${i - prevFactCount}"` : "";
      return factCardMarkup(fact, i, animateAttrs);
    });
    const skipped = live && Boolean(skippedClaimEventForPage(page));
    if (facts.length) {
      return `<ol class="facts-list" aria-label="Cited facts">${facts.join("")}</ol>`;
    }
    if (live) {
      return skipped ? skippedHeroCopy(page) : EMPTY_HERO_LIVE_NO_FACTS;
    }
    return `<p class="muted">No cited facts on this topic yet.</p>`;
  }

  function primarySourceFact(page) {
    const facts = page?.facts ?? [];
    return facts[0] ?? null;
  }

  function supportingLinesHtml(page, presentation, primaryFactIndex = 0) {
    const facts = page?.facts ?? [];
    const heroes = new Set((presentation?.datapoints ?? []).map((d) => d.factIndex));
    const lines = [];
    facts.forEach((fact, i) => {
      if (i === primaryFactIndex) return;
      if (heroes.has(i)) return;
      const text = factDisplayText(fact);
      if (text) lines.push(`<li>${escapeHtml(text)}</li>`);
    });
    if (!lines.length) return "";
    return `<ul class="topic-slide__support" aria-label="Supporting context">${lines.slice(0, 2).join("")}</ul>`;
  }

  function heroStatHtml(datapoint, secondary = false) {
    if (!datapoint) return "";
    const cls = secondary
      ? "topic-slide__hero-stat topic-slide__hero-stat--secondary"
      : "topic-slide__hero-stat";
    const unit = datapoint.unit
      ? `<span class="topic-slide__hero-unit">${escapeHtml(datapoint.unit)}</span>`
      : "";
    return `<p class="${cls}" data-animate="enter"><span class="topic-slide__hero-value">${escapeHtml(datapoint.value)}</span>${unit}</p>`;
  }

  function visualBlockHtml(page, presentation) {
    const status = presentation?.imageStatus;
    if (presentation?.heroImageUrl) {
      const w = presentation.thumbWidth ?? 640;
      const h = presentation.thumbHeight ?? 480;
      const alt = escapeHtml(presentation.heroImageAlt ?? page.title ?? "Topic image");
      const credit = presentation.heroImageCredit
        ? `<p class="topic-slide__credit">${escapeHtml(presentation.heroImageCredit)}</p>`
        : "";
      return `<div class="topic-slide__visual"><img class="topic-slide__img" src="${escapeHtml(presentation.heroImageUrl)}" alt="${alt}" width="${w}" height="${h}" loading="lazy" decoding="async">${credit}</div>`;
    }
    const loading = status === "loading" || (live && !status && (page.facts?.length ?? 0) > 0);
    if (!loading) return "";
    return `<div class="topic-slide__visual topic-slide__visual--placeholder topic-slide__visual--loading" aria-hidden="true"></div>`;
  }

  function slideHelpers(page) {
    const speakerLabel = formatSpeaker(page.currentSpeaker, live);
    const clock = formatClock(page.createdAtMs);
    const eyebrow = [speakerLabel, clock].filter(Boolean).join(" · ");
    const factsList = page?.facts ?? [];
    const primaryFact = factsList[0];
    return {
      title: insightHeadline(page, live, true),
      eyebrow,
      hook: spokenHook(page),
      keyFact: primaryFact ? factDisplayText(primaryFact) : "",
      imageLoading: page?.presentation?.imageStatus === "loading",
    };
  }

  function buildPresentationSlideHtml(page) {
    return renderSlideFrameHtml(page, slideHelpers(page));
  }

  function buildSlideFrameHtml(page, prevFactCount = 0) {
    const pageId = page?.id;
    if (presentationEnabled && (page?.facts?.length ?? 0) > 0) {
      return buildPresentationSlideHtml(page);
    }
    const factsBlock = slideFactsHtml(page, pageId, prevFactCount);
    const hook = spokenHook(page);
    const hookBlock = hook ? `<p class="spoken-hook">"${escapeHtml(hook)}"</p>` : "";
    const speakerLabel = formatSpeaker(page.currentSpeaker, live);
    const speakerLine = [speakerLabel, formatClock(page.createdAtMs)].filter(Boolean).join(" · ");
    const title = insightHeadline(page, live);
    return `
    ${speakerLine ? `<p class="speaker">${escapeHtml(speakerLine)}</p>` : ""}
    <h3 class="topic-slide__title">${escapeHtml(title)}</h3>
    ${factsBlock}
    ${hookBlock}
  `;
  }

  function clearDeckEmpty() {
    if (!detailEl) return;
    for (const node of detailEl.querySelectorAll(".insight-deck__empty, .insight-deck__partial")) {
      node.remove();
    }
  }

  function showDeckEmpty() {
    if (!detailEl || !live) return;
    if (detailEl.querySelector(".topic-slide")) return;
    const status = deriveLiveStatus(lastSnapshot, {
      partialText: livePartialText,
      isLive: sessionIsLive,
    });
    detailEl.innerHTML = deckEmptyHtml(status);
  }

  function refreshLiveChrome() {
    if (!live) return;
    const snapshot = lastSnapshot ?? { pages: [], timeline: [] };
    const status = deriveLiveStatus(snapshot, {
      partialText: livePartialText,
      isLive: sessionIsLive,
    });
    const lookups = (snapshot.researchRequests ?? 0) + (snapshot.researchCacheHits ?? 0);
    const insightCount = (snapshot.pages ?? []).filter((p) => (p.facts?.length ?? 0) > 0).length;
    const skippedCount = feedEvents.filter((e) => FEED_SKIP_TYPES.has(e.type)).length;

    if (sessionMeta) {
      if (recordPhase === "stopped") {
        sessionMeta.textContent = "Session complete. Save your slides or record again.";
      } else if (recordPhase === "paused") {
        sessionMeta.textContent = "Recording paused. Tap Resume to continue.";
      } else if (recordPhase === "requesting-permission") {
        sessionMeta.textContent = "Allow the microphone to start recording";
      } else if (recordPhase === "connecting") {
        sessionMeta.textContent = "Connecting…";
      } else if (recordPhase === "reconnecting") {
        sessionMeta.textContent = "Reconnecting…";
      } else if (recordPhase === "stopping") {
        sessionMeta.textContent = "Stopping…";
      } else if (recordPhase === "saving") {
        sessionMeta.textContent = "Saving to your account…";
      } else if (["denied", "no-device", "insecure", "token-missing", "token-error", "error"].includes(recordPhase)) {
        sessionMeta.textContent = "Recording stopped. Tap Record to try again.";
      } else if (!sessionIsLive) {
        sessionMeta.textContent = "Tap Record when you are ready to speak";
      } else {
        switch (status.state) {
          case "hearing":
            sessionMeta.textContent = "Hearing you…";
            break;
          case "researching":
            sessionMeta.textContent = "Researching…";
            break;
          case "waitingSentence":
            sessionMeta.textContent = "Finish the sentence";
            break;
          case "skipped":
            sessionMeta.textContent = "Last claim skipped. Open Topics to see why.";
            break;
          case "noMatch":
            sessionMeta.textContent = "No on-topic match for the last claim";
            break;
          case "insight":
            sessionMeta.textContent = "Recording";
            break;
          default:
            sessionMeta.textContent = "Slides appear as you speak";
        }
      }
      sessionMeta.hidden = !sessionMeta.textContent;
    }

    const researchTrigger = document.getElementById("session-research-trigger");
    if (researchNote) {
      let body = "Lookups · 0";
      if (!sessionIsLive) {
        body = "Lookups · 0";
      } else if (status.state === "skipped") {
        body = "Last claim skipped. Open Topics to see why.";
      } else if (status.state === "noMatch") {
        body = "No on-topic match for the last claim";
      } else {
        body = `Lookups · ${lookups}`;
      }
      researchNote.textContent = body;
      if (researchTrigger) {
        const short =
          lookups > 0
            ? `Session details, ${lookups} lookup${lookups === 1 ? "" : "s"}`
            : "Session details, lookups on standby";
        researchTrigger.setAttribute("aria-label", short);
      }
    }

    if (momentsPeek) {
      if (insightCount > 0 || skippedCount > 0) {
        momentsPeek.textContent = `${insightCount} topic${insightCount === 1 ? "" : "s"} · ${skippedCount} skipped`;
      } else if (sessionIsLive) {
        momentsPeek.textContent = "Topics appear here as you talk";
      } else {
        momentsPeek.textContent = "";
      }
    }

    if (btnTimeline) {
      const hasFeed = feedEvents.length > 0;
      btnTimeline.classList.toggle("has-moments-badge", hasFeed && !momentsOpen);
    }

    if ((snapshot.pages ?? []).length === 0 && detailEl && !detailEl.querySelector(".topic-slide")) {
      showDeckEmpty();
    }
  }

  function updateLiveContext(ctx = {}) {
    if (typeof ctx.partialText === "string") livePartialText = ctx.partialText;
    if (typeof ctx.isLive === "boolean") sessionIsLive = ctx.isLive;
    if (typeof ctx.recordPhase === "string") recordPhase = ctx.recordPhase;
    refreshLiveChrome();
  }

  function rebuildSlideIndex() {
    topicOrder = pages.map((page) => page.id);
    pageOrder = [];
    slideById.clear();
    for (const page of pages) {
      const parts = slidePartsForPage(page);
      for (const part of parts) {
        pageOrder.push(part.id);
        slideById.set(part.id, part);
      }
    }
  }

  function upsertSlide(page, { isNew = false } = {}) {
    if (!detailEl || !page?.id) return;
    clearDeckEmpty();
    const topicId = pageIdFromSlideId(page.id);
    const sourcePage = pageById.get(topicId) ?? page;
    const parts = slidePartsForPage(sourcePage);
    const prevFactCount = factCountsByPage.get(topicId) ?? 0;
    factCountsByPage.set(topicId, sourcePage.facts?.length ?? 0);
    for (const part of parts) {
      const slideId = part.id;
      let slide = detailEl.querySelector(`.topic-slide[data-page-id="${CSS.escape(slideId)}"]`);
      if (!slide) {
        slide = document.createElement("article");
        slide.className = "topic-slide";
        slide.dataset.pageId = slideId;
        slide.dataset.topicId = topicId;
        detailEl.appendChild(slide);
        isNew = true;
      }
      const skipped = live && Boolean(skippedClaimEventForPage(sourcePage));
      slide.classList.toggle("insight-hero--skipped", skipped);
      const frameHost = document.createElement("div");
      frameHost.innerHTML = buildSlideFrameHtml(part.page, isNew ? 0 : prevFactCount);
      const frame = frameHost.firstElementChild;
      if (frame && !frame.querySelector(".slide-media, .topic-slide__visual, .slide-gallery")) {
        frame.classList.add("topic-slide__frame--no-image");
      }
      slide.replaceChildren(frame ?? frameHost);
      bindSlideInteractions(slide, {
        onBrokenImage(url) {
          const current = pageById.get(topicId);
          if (!current) return;
          const broken = new Set(current.presentation?.brokenImages ?? []);
          broken.add(url);
          current.presentation = { ...(current.presentation ?? {}), brokenImages: [...broken] };
          pageById.set(topicId, current);
          upsertSlide(current, { isNew: false });
          if (pageIdFromSlideId(selectedId) === topicId) syncDeckClasses();
        },
        onImageMeasured(url, width, height) {
          const current = pageById.get(topicId);
          if (!current || !url || !width || !height) return;
          const images = (current.presentation?.images ?? []).map((image) => {
            const src = image.url ?? image.heroImageUrl ?? "";
            if (src !== url || (image.width === width && image.height === height)) return image;
            return { ...image, width, height };
          });
          const changed = images.some((image, index) => image !== (current.presentation?.images ?? [])[index]);
          if (!changed) return;
          current.presentation = { ...(current.presentation ?? {}), images };
          pageById.set(topicId, current);
          upsertSlide(current, { isNew: false });
          if (pageIdFromSlideId(selectedId) === topicId) syncDeckClasses();
        },
      });
      if (isNew) {
        slide.dataset.animate = "enter";
        markEnterAnimation(slide);
      }
    }
  }

  function syncDeckClasses() {
    if (!detailEl || (!live && !presentationEnabled)) return;
    const idx = selectedId ? pageOrder.indexOf(selectedId) : -1;
    for (const id of pageOrder) {
      const slide = detailEl.querySelector(`.topic-slide[data-page-id="${CSS.escape(id)}"]`);
      if (!slide) continue;
      const slideIdx = pageOrder.indexOf(id);
      slide.classList.toggle("is-active", id === selectedId);
      slide.classList.toggle("is-prior", idx >= 0 && slideIdx < idx);
      slide.classList.remove("is-building");
      if (id === selectedId) {
        const page = pageById.get(pageIdFromSlideId(id));
        const hasFacts = (page?.facts?.length ?? 0) > 0;
        const skipped = Boolean(skippedClaimEventForPage(page));
        const imageLoading =
          presentationEnabled &&
          hasFacts &&
          page.presentation?.imageStatus === "loading";
        if (page && !hasFacts && !skipped) slide.classList.add("is-building");
        else if (imageLoading) slide.classList.add("is-building");
      }
    }
    const active = detailEl.querySelector(".topic-slide.is-active");
    if (active) {
      const rect = active.getBoundingClientRect();
      const offscreen = rect.bottom < 0 || rect.top > window.innerHeight;
      if (offscreen) {
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        active.scrollIntoView({
          inline: "nearest",
          block: "nearest",
          behavior: reduced ? "auto" : "smooth",
        });
      }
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
    const facts = factsList.map((fact, i) => {
      const animateAttrs =
        live && i >= prevFactCount
          ? ` data-animate="enter" style="--stagger:${i - prevFactCount}"`
          : "";
      return factCardMarkup(fact, i, animateAttrs);
    });
    const skipped = live && Boolean(skippedClaimEventForPage(page));
    detailEl.classList.toggle("insight-hero--skipped", skipped);
    const factsBlock = facts.length
      ? `<ol class="facts-list" aria-label="Cited facts">${facts.join("")}</ol>`
      : live
        ? skipped
          ? skippedHeroCopy(page)
          : EMPTY_HERO_LIVE_NO_FACTS
        : `<p class="muted">No cited facts on this topic yet.</p>`;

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
      : "";

    const speakerLabel = formatSpeaker(page.currentSpeaker, live);
    const speakerLine = [speakerLabel, formatClock(page.createdAtMs)].filter(Boolean).join(" · ");

    detailEl.innerHTML = `
    ${speakerLine ? `<p class="speaker">${escapeHtml(speakerLine)}</p>` : ""}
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
    const deckNav = document.getElementById("deck-nav");
    const showNav = pageOrder.length > 1;
    if (deckNav) deckNav.hidden = !showNav;
    const idx = pageOrder.indexOf(selectedId);
    if (idx < 0) {
      if (carouselCount) carouselCount.textContent = "0 of 0";
      if (btnPrev) btnPrev.disabled = true;
      if (btnNext) btnNext.disabled = true;
      return;
    }
    const slide = slideById.get(selectedId);
    const topicIdx = topicOrder.indexOf(pageIdFromSlideId(selectedId));
    const topicCount = topicOrder.length || pageOrder.length;
    if (carouselCount) {
      carouselCount.textContent =
        slide?.continuation
          ? `Slide ${Math.max(topicIdx, 0) + 1} of ${topicCount}, continued`
          : `Slide ${Math.max(topicIdx, 0) + 1} of ${topicCount}`;
    }
    if (btnPrev) btnPrev.disabled = idx <= 0;
    if (btnNext) btnNext.disabled = idx >= pageOrder.length - 1;
    const page = pageById.get(pageIdFromSlideId(selectedId));
    const count = `${topicOrder.length} topic${topicOrder.length === 1 ? "" : "s"}`;
    if (momentsPeek) momentsPeek.textContent = count;
  }

  function selectPage(pageId, writeHash = true) {
    const topicId = pageIdFromSlideId(pageId);
    const slideId = slideById.has(pageId) ? pageId : topicId;
    if (!slideId || !pageById.has(topicId)) return;
    selectedId = slideId;
    pageId = topicId;
    const page = pageById.get(pageId);
    if (live || presentationEnabled) {
      if (!live) detailEl.replaceChildren();
      upsertSlide(page);
      syncDeckClasses();
    } else {
      renderInsightHero(page);
    }
    for (const node of feedNodes) {
      node.classList.toggle("hot", pageIdFromSlideId(node.dataset.refId) === pageId);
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
    setMomentsOpen(stored);
    syncBrowseAffordance();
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
    rebuildSlideIndex();
    feedEvents = timeline.filter((event) => FEED_TYPES.has(event.type));
    createdAt.clear();
    for (const event of timeline) {
      if (event.type === "page-created" && event.refId && !createdAt.has(event.refId)) {
        createdAt.set(event.refId, event.mediaMs ?? 0);
      }
    }
    renderFeed();
  }

  function applySnapshot(snapshot, ctx = {}) {
    lastSnapshot = snapshot;
    if (typeof ctx.partialText === "string") livePartialText = ctx.partialText;
    if (typeof ctx.isLive === "boolean") sessionIsLive = ctx.isLive;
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
    if (live && newest?.refId) {
      selectPage(newest.refId, false);
    } else if (pages.length === 0) {
      selectedId = null;
      if (live) showDeckEmpty();
      else renderInsightHero(null);
      updateCarouselChrome();
    } else if (!live) {
      const linked = decodeURIComponent(location.hash.replace(/^#/, ""));
      const linkedId = pageIdFromSlideId(linked);
      const openId =
        linked && (slideById.has(linked) || pageById.has(linkedId))
          ? linked
          : (topicOrder[0] ?? pages[0]?.id);
      selectPage(openId, false);
      updateCarouselChrome();
    } else if (live) {
      syncDeckClasses();
    }
    refreshLiveChrome();
  }

  function getLastSnapshot() {
    return lastSnapshot;
  }

  function patchPagePresentation(pageId, presentation) {
    const page = pageById.get(pageId);
    if (!page) return;
    page.presentation = { ...(page.presentation ?? {}), ...presentation };
    pageById.set(pageId, page);
    pages = pages.map((p) => (p.id === pageId ? page : p));
    if (lastSnapshot?.pages) {
      lastSnapshot = {
        ...lastSnapshot,
        pages: lastSnapshot.pages.map((p) => (p.id === pageId ? page : p)),
      };
    }
    const prevFactCount = factCountsByPage.get(pageId) ?? (page.facts?.length ?? 0);
    rebuildSlideIndex();
    upsertSlide(page, { isNew: false });
    factCountsByPage.set(pageId, page.facts?.length ?? prevFactCount);
    if (pageIdFromSlideId(selectedId) === pageId) syncDeckClasses();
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
    if (momentsPanel) momentsPanel.hidden = !momentsOpen;
  });

  document.addEventListener("keydown", (event) => {
    const target = event.target;
    if (target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable='true']")) return;
    const stage = detailEl?.closest(".insight-stage") ?? detailEl;
    if (!stage || !(target === document.body || stage.contains(target))) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveTopic(-1);
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      moveTopic(1);
    }
  });

  if (detailEl) {
    detailEl.classList.add("insight-deck");
    showDeckEmpty();
    let touchStartX = 0;
    let touchStartY = 0;
    detailEl.addEventListener(
      "touchstart",
      (event) => {
        const t = event.touches[0];
        if (!t) return;
        touchStartX = t.clientX;
        touchStartY = t.clientY;
      },
      { passive: true },
    );
    detailEl.addEventListener(
      "touchend",
      (event) => {
        const t = event.changedTouches[0];
        if (!t) return;
        const deltaX = t.clientX - touchStartX;
        const deltaY = t.clientY - touchStartY;
        if (Math.abs(deltaX) < 52) return;
        if (Math.abs(deltaX) < Math.abs(deltaY) * 1.2) return;
        moveTopic(deltaX > 0 ? -1 : 1);
      },
      { passive: true },
    );
    detailEl.addEventListener("click", (event) => {
      const slide = event.target.closest?.(".topic-slide");
      if (!slide?.dataset?.pageId) return;
      if (slide.dataset.pageId !== selectedId) selectPage(slide.dataset.pageId, true);
    });
  }

  return {
    applySnapshot,
    getLastSnapshot,
    revealWorkspace,
    selectPage,
    moveTopic,
    updateLiveContext,
    patchPagePresentation,
    deriveLiveStatus: (ctx) =>
      deriveLiveStatus(lastSnapshot, {
        partialText: livePartialText,
        isLive: sessionIsLive,
        ...ctx,
      }),
  };
}