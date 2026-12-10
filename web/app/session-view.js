import { apiFetch, loadApiConfig } from "./api-client.js";
import { createInsightWorkspace } from "./insight-workspace.js";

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

      const navPresent = document.getElementById("nav-present");
      if (navPresent && (data.snapshot?.pages?.length ?? 0) > 0) {
        navPresent.hidden = false;
        navPresent.href = `present.html?id=${encodeURIComponent(sessionId)}`;
      }

      const meta = document.getElementById("session-meta");
      if (meta) {
        const facts = (data.snapshot?.pages ?? []).filter((p) => (p.facts?.length ?? 0) > 0).length;
        meta.textContent = `Read-only · ${facts} insight${facts === 1 ? "" : "s"} · your account`;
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

      loadStatus.hidden = true;
      workspaceEl.hidden = false;
    } catch (err) {
      loadStatus.textContent =
        err instanceof Error ? err.message : "Could not load session.";
      loadStatus.classList.add("is-bad");
    }
  }
}