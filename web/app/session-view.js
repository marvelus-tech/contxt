import { apiFetch, loadApiConfig } from "./api-client.js";
import { runAuthHandoff } from "./api-session.js";

await runAuthHandoff("./api-config.json", { signInPath: "./index.html" });
import { repairCitationFactsInPages } from "./fact-repair.js";
import { enrichPagePresentation, enqueuePageEnrichment } from "./topic-presentation.js";
import { createInsightWorkspace } from "./insight-workspace.js";
import { normalizeSavedSnapshot } from "./snapshot-normalize.js";
import { mountTranscriptPanel } from "./transcript-panel.js";

const params = new URLSearchParams(location.search);
const sessionId = params.get("id")?.trim();
const loadStatus = document.getElementById("load-status");
const workspaceEl = document.getElementById("workspace");

if (!sessionId) {
  loadStatus.textContent = "Missing session id.";
  loadStatus.classList.add("is-bad");
} else {
  const config = await loadApiConfig();
  const apiBase = config.apiBaseUrl?.trim() ?? "";
  if (!apiBase) {
    loadStatus.textContent = "API is not configured on this site.";
    loadStatus.classList.add("is-bad");
  } else {
    try {
      const data = await apiFetch(apiBase, `/api/sessions/${sessionId}`);
      const title = data.session?.title ?? "Saved session";
      document.getElementById("session-title").textContent = title;
      document.title = `CNTXT | ${title}`;

      const normalized = normalizeSavedSnapshot(data.snapshot ?? {});
      await repairCitationFactsInPages(normalized.pages);
      mountTranscriptPanel({
        trigger: document.getElementById("btn-transcript"),
        mode: "saved",
        lines: normalized.transcript ?? [],
      });
      const citedCount = normalized.pages.filter((p) => (p.facts?.length ?? 0) > 0).length;

      const navPresent = document.getElementById("nav-present");
      if (navPresent && normalized.pages.length > 0) {
        navPresent.hidden = false;
        navPresent.href = `present.html?id=${encodeURIComponent(sessionId)}`;
      }
      const shareBtn = document.getElementById("btn-share");
      if (shareBtn) {
        shareBtn.hidden = false;
        shareBtn.addEventListener("click", async () => {
          try {
            const shared = await apiFetch(apiBase, `/api/sessions/${sessionId}/share-link`, { method: "POST" });
            const token = String(shared.shareToken ?? "").trim();
            if (!token) throw new Error("No share token returned.");
            const url = new URL("share.html", location.href);
            url.searchParams.set("t", token);
            await navigator.clipboard.writeText(url.toString());
            shareBtn.textContent = "Link copied";
          } catch (err) {
            shareBtn.textContent = err instanceof Error ? err.message : "Share failed";
          }
        });
      }

      const meta = document.getElementById("session-meta");
      if (meta) {
        if (normalized.transcriptOnly) {
          meta.textContent = `${normalized.lineCount} transcript line${normalized.lineCount === 1 ? "" : "s"}`;
        } else {
          meta.textContent = `${citedCount} topic${citedCount === 1 ? "" : "s"}`;
        }
      }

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
          researchNote: null,
          sessionMeta: document.getElementById("session-meta"),
        },
        { mode: "readonly", presentation: true, showHeroStats: false },
      );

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

      loadStatus.hidden = true;
      workspaceEl.hidden = false;
    } catch (err) {
      loadStatus.textContent =
        err instanceof Error ? err.message : "Could not load session.";
      loadStatus.classList.add("is-bad");
    }
  }
}