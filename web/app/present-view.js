import { apiFetch, loadApiConfig } from "./api-client.js";
import { normalizeSavedSnapshot } from "./snapshot-normalize.js";
import { enrichPagePresentation, enqueuePageEnrichment } from "./topic-presentation.js";
import {
  bindSlideInteractions,
  renderSlideFrameHtml,
  slidePartsForPage,
  slideTitleForPage,
} from "./slide-layouts.js";
import { mountTranscriptPanel } from "./transcript-panel.js";

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function pageHeadline(page) {
  return slideTitleForPage(page);
}

function renderDeck(pages) {
  return pages
    .flatMap((page, index) =>
      slidePartsForPage(page).map((part) => {
        const frame = renderSlideFrameHtml(part.page, {
          title: pageHeadline(page),
          eyebrow: `Slide ${index + 1} of ${pages.length}`,
          hook: String(page.currentClaim ?? "").trim(),
          keyFact: part.page.facts?.[0]?.text ?? "",
        });
        return `<section class="present-page" id="${escapeHtml(part.id)}">${frame}</section>`;
      }),
    )
    .join("");
}

async function loadSnapshot() {
  const params = new URLSearchParams(location.search);
  const shared = params.get("shared") === "1";
  const token = params.get("t")?.trim();
  const sessionId = params.get("id")?.trim();
  const config = await loadApiConfig();
  const apiBase = config.apiBaseUrl?.trim() ?? "";
  if (!apiBase) throw new Error("API is not configured.");

  if (shared && token) {
    const res = await fetch(`${apiBase.replace(/\/$/, "")}/api/public/share/${encodeURIComponent(token)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Could not load share.");
    const normalized = normalizeSavedSnapshot(data.snapshot ?? {});
    return {
      title: data.session?.title,
      pages: normalized.pages,
      transcript: normalized.transcript ?? [],
      back: "share.html?t=" + encodeURIComponent(token),
    };
  }
  if (!sessionId) {
    const err = new Error("No session selected.");
    err.empty = true;
    throw err;
  }
  const data = await apiFetch(apiBase, `/api/sessions/${sessionId}`);
  const normalized = normalizeSavedSnapshot(data.snapshot ?? {});
  return {
    title: data.session?.title,
    pages: normalized.pages,
    transcript: normalized.transcript ?? [],
    back: `session.html?id=${encodeURIComponent(sessionId)}`,
  };
}

const root = document.getElementById("present-root");
const back = document.getElementById("back-workspace");
const pages = [];
let current = 0;

try {
  const loaded = await loadSnapshot();
  if (back) back.href = loaded.back;
  document.title = `CNTXT | Slideshow · ${loaded.title ?? "Session"}`;
  pages.push(...loaded.pages);
  mountTranscriptPanel({
    trigger: document.getElementById("btn-transcript"),
    mode: "saved",
    lines: loaded.transcript ?? [],
  });
  const html = renderDeck(loaded.pages);
  root.innerHTML = html || '<p class="muted present-page">No topics to present yet.</p>';
  bindSlideInteractions(root);
  for (const page of loaded.pages) {
    if (!(page.facts?.length > 0)) continue;
    enqueuePageEnrichment(page.id, async (signal) => {
      page.presentation = await enrichPagePresentation(page, { signal });
      const htmlNext = renderDeck(loaded.pages);
      const keep = current;
      root.innerHTML = htmlNext;
      bindSlideInteractions(root);
      current = keep;
      document.querySelectorAll(".present-page")[current]?.scrollIntoView({ block: "start" });
      if (page.presentation?.imageStatus === "retry") {
        window.setTimeout(() => {
          enqueuePageEnrichment(`${page.id}-retry`, async (retrySignal) => {
            page.presentation = await enrichPagePresentation(page, { signal: retrySignal });
            const again = renderDeck(loaded.pages);
            const stay = current;
            root.innerHTML = again;
            bindSlideInteractions(root);
            current = stay;
            document.querySelectorAll(".present-page")[current]?.scrollIntoView({ block: "start" });
          }).catch(() => {});
        }, 1200);
      }
    }).catch(() => {});
  }
} catch (err) {
  const empty = err && typeof err === "object" && "empty" in err;
  document.querySelector(".present-nav")?.setAttribute("hidden", "");
  root.innerHTML = empty
    ? `<section class="present-page"><h1>Nothing to play</h1><p class="muted">Open a saved session or a share link, then choose Play slideshow.</p><p><a href="../sessions/">Back to Sessions</a></p></section>`
    : `<p class="muted present-page">${escapeHtml(err instanceof Error ? err.message : "Load failed.")}</p>`;
}

function syncCurrentFromScroll() {
  const sections = [...document.querySelectorAll(".present-page")];
  if (!sections.length) return;
  const marker = window.scrollY + Math.min(180, window.innerHeight * 0.28);
  let best = 0;
  sections.forEach((section, index) => {
    if (section.offsetTop <= marker) best = index;
  });
  current = best;
}

function move(step) {
  const sections = [...document.querySelectorAll(".present-page")];
  if (!sections.length) return;
  syncCurrentFromScroll();
  current = Math.max(0, Math.min(sections.length - 1, current + step));
  sections[current]?.scrollIntoView({ behavior: "smooth", block: "start" });
}

document.getElementById("btn-slide-prev")?.addEventListener("click", () => move(-1));
document.getElementById("btn-slide-next")?.addEventListener("click", () => move(1));
