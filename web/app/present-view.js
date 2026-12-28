import { apiFetch, loadApiConfig } from "./api-client.js";
import { normalizeSavedSnapshot } from "./snapshot-normalize.js";

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function pageHeadline(page) {
  const fact = page.facts?.[0];
  const fromSource = String(fact?.sourceTitle ?? "").trim();
  if (fromSource) return fromSource;
  const claim = String(page.currentClaim ?? "").trim();
  if (claim) {
    const sentence = claim.match(/^[^.!?]+[.!?]?/)?.[0]?.trim();
    return sentence || claim;
  }
  return String(page.title ?? "Topic").trim() || "Topic";
}

function renderDeck(pages) {
  return pages
    .map((page, index) => {
      const facts = (page.facts ?? [])
        .slice(0, 5)
        .map((fact) => {
          const body = String(fact.text ?? "").trim();
          const url = String(fact.sourceUrl ?? "").trim();
          const link = /^https?:\/\//i.test(url)
            ? ` <a href="${escapeHtml(url)}" rel="noopener noreferrer" target="_blank">Source</a>`
            : "";
          return `<li>${escapeHtml(body)}${link}</li>`;
        })
        .join("");
      return `<section class="present-page" id="${escapeHtml(page.id)}">
  <p class="eyebrow">Topic ${index + 1} of ${pages.length}</p>
  <h1>${escapeHtml(pageHeadline(page))}</h1>
  <p class="claim">${escapeHtml(page.currentClaim ?? "")}</p>
  <h2 class="eyebrow">Cited facts</h2>
  <ul>${facts || "<li>No cited facts on this topic.</li>"}</ul>
</section>`;
    })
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
  document.title = `CNTXT | Present · ${loaded.title ?? "Session"}`;
  const html = renderDeck(loaded.pages);
  pages.push(...loaded.pages);
  root.innerHTML = html || '<p class="muted present-page">No topics to present yet.</p>';
} catch (err) {
  const empty = err && typeof err === "object" && "empty" in err;
  document.querySelector(".present-nav")?.setAttribute("hidden", "");
  root.innerHTML = empty
    ? `<section class="present-page"><h1>Nothing to present</h1><p class="muted">Open a saved session or a share link, then choose Present.</p><p><a href="sessions.html">Back to my sessions</a></p></section>`
    : `<p class="muted present-page">${escapeHtml(err instanceof Error ? err.message : "Load failed.")}</p>`;
}

function move(step) {
  const sections = [...document.querySelectorAll(".present-page")];
  if (!sections.length) return;
  current = Math.max(0, Math.min(sections.length - 1, current + step));
  sections[current]?.scrollIntoView({ behavior: "smooth", block: "start" });
}

document.getElementById("btn-slide-prev")?.addEventListener("click", () => move(-1));
document.getElementById("btn-slide-next")?.addEventListener("click", () => move(1));