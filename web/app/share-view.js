import { loadApiConfig } from "./api-client.js";
import { repairCitationFactsInPages } from "./fact-repair.js";
import { enrichPagePresentation, enqueuePageEnrichment } from "./topic-presentation.js";
import { createInsightWorkspace } from "./insight-workspace.js";
import { normalizeSavedSnapshot } from "./snapshot-normalize.js";
import { mountTranscriptPanel } from "./transcript-panel.js";

const token = new URLSearchParams(location.search).get("t")?.trim();
const loadStatus = document.getElementById("load-status");
const workspaceEl = document.getElementById("workspace");
const btnPresent = document.getElementById("btn-present");

if (!token) {
  loadStatus.innerHTML = `Missing or invalid share link. <a href="../sessions/">Open Sessions</a>`;
  loadStatus.classList.add("is-bad");
} else {
  const config = await loadApiConfig();
  const apiBase = config.apiBaseUrl?.trim() ?? "";
  if (!apiBase) {
    loadStatus.textContent = "Shared sessions require the API on this site.";
    loadStatus.classList.add("is-bad");
  } else {
    try {
      const res = await fetch(`${apiBase.replace(/\/$/, "")}/api/public/share/${encodeURIComponent(token)}`, {
        credentials: "omit",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not load share.");
      document.getElementById("session-title").textContent = data.session?.title ?? "Shared session";
      document.title = `CNTXT | ${data.session?.title ?? "Shared session"}`;

      const workspace = createInsightWorkspace(
        {
          workspaceEl,
          feedEl: document.getElementById("feed"),
          detailEl: document.getElementById("topic-detail"),
          searchEl: document.getElementById("topic-search"),
          carouselCount: document.getElementById("carousel-count"),
          momentsPeek: document.getElementById("moments-peek"),
          momentsPanel: document.getElementById("moments-panel"),
          btnBrowse: document.getElementById("btn-browse"),
          btnCloseMoments: document.getElementById("btn-close-moments"),
          btnPrev: document.getElementById("btn-prev"),
          btnNext: document.getElementById("btn-next"),
          sessionMeta: document.getElementById("session-meta"),
        },
        { mode: "readonly", presentation: true, showHeroStats: false },
      );

      const normalized = normalizeSavedSnapshot(data.snapshot ?? {});
      await repairCitationFactsInPages(normalized.pages);
      mountTranscriptPanel({
        trigger: document.getElementById("btn-transcript"),
        mode: "saved",
        lines: normalized.transcript ?? [],
      });

      workspace.revealWorkspace();
      workspace.applySnapshot({
        pages: normalized.pages,
        timeline: normalized.timeline,
        pagesCreated: data.snapshot?.meta?.pagesCreated,
        pagesUpdated: data.snapshot?.meta?.pagesUpdated,
        researchRequests: data.snapshot?.meta?.researchRequests,
      });
      for (const page of normalized.pages) {
        if (!(page.facts?.length > 0) || page.presentation?.images?.length || page.presentation?.heroImageUrl) continue;
        workspace.patchPagePresentation(page.id, { imageStatus: "loading" });
        enqueuePageEnrichment(page.id, async (signal) => {
          const presentation = await enrichPagePresentation(page, { signal });
          workspace.patchPagePresentation(page.id, presentation);
          if (presentation.imageStatus === "retry") {
            window.setTimeout(() => {
              enqueuePageEnrichment(`${page.id}-retry`, async (retrySignal) => {
                workspace.patchPagePresentation(
                  page.id,
                  await enrichPagePresentation(page, { signal: retrySignal }),
                );
              }).catch(() => {});
            }, 1200);
          }
        }).catch(() => {
          workspace.patchPagePresentation(page.id, { imageStatus: "retry" });
        });
      }

      if (btnPresent && normalized.pages.length > 0) {
        btnPresent.hidden = false;
        btnPresent.href = `present.html?t=${encodeURIComponent(token)}&shared=1`;
      }

      const meta = document.getElementById("session-meta");
      if (meta && normalized.transcriptOnly) {
        meta.textContent = `Shared transcript · ${normalized.lineCount} line${normalized.lineCount === 1 ? "" : "s"}`;
      }

      loadStatus.hidden = true;
      workspaceEl.hidden = false;
    } catch (err) {
      loadStatus.textContent =
        err instanceof Error && err.message !== "Not found."
          ? err.message
          : "This share link is missing or no longer available.";
      loadStatus.classList.add("is-bad");
    }
  }
}