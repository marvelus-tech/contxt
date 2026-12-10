import { loadApiConfig } from "./api-client.js";
import { createInsightWorkspace } from "./insight-workspace.js";

const token = new URLSearchParams(location.search).get("t")?.trim();
const loadStatus = document.getElementById("load-status");
const workspaceEl = document.getElementById("workspace");
const btnPresent = document.getElementById("btn-present");

if (!token) {
  loadStatus.textContent = "Missing or invalid share link.";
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
        { mode: "readonly" },
      );

      workspace.revealWorkspace();
      workspace.applySnapshot({
        pages: data.snapshot?.pages ?? [],
        timeline: data.snapshot?.timeline ?? [],
        pagesCreated: data.snapshot?.meta?.pagesCreated,
        pagesUpdated: data.snapshot?.meta?.pagesUpdated,
        researchRequests: data.snapshot?.meta?.researchRequests,
      });

      if (btnPresent && (data.snapshot?.pages?.length ?? 0) > 0) {
        btnPresent.hidden = false;
        btnPresent.href = `present.html?t=${encodeURIComponent(token)}&shared=1`;
      }

      loadStatus.hidden = true;
      workspaceEl.hidden = false;
    } catch (err) {
      loadStatus.textContent =
        err instanceof Error ? err.message : "Could not load shared session.";
      loadStatus.classList.add("is-bad");
    }
  }
}