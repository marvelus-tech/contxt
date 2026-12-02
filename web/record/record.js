import { bindMicrophone } from "./mic.js";
import { createInsightWorkspace } from "./insight-workspace.js";
import { saveSnapshotToAccount } from "./record-save.js";

const partialEl = document.getElementById("partial");
const heardLive = document.getElementById("heard-live");
const transcriptEl = document.getElementById("transcript");
const meterEl = document.getElementById("mic-meter");
const statusEl = document.getElementById("mic-status");
const heardDetails = document.getElementById("heard-details");
const sessionActions = document.getElementById("session-actions");
const btnRecordAgain = document.getElementById("btn-record-again");
const btnDownload = document.getElementById("btn-download-snapshot");
const micLabel = document.getElementById("mic-label");
const btnMic = document.getElementById("btn-mic");
const sessionMeta = document.getElementById("session-meta");
const workspaceEl = document.getElementById("workspace");
const micStrip = document.querySelector(".mic-strip");

const workspace = createInsightWorkspace(
  {
    workspaceEl: document.getElementById("workspace"),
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
    researchNote: document.getElementById("research-note"),
    sessionMeta,
  },
  { mode: "live" },
);

workspace.revealWorkspace();

const failedPhases = new Set(["denied", "no-device", "insecure", "token-missing", "token-error", "error"]);
const listeningPhases = new Set(["live", "connecting", "reconnecting", "requesting-permission"]);

function setWorkspaceBusy(busy) {
  if (!workspaceEl) return;
  if (busy) {
    workspaceEl.setAttribute("aria-busy", "true");
    window.setTimeout(() => workspaceEl.removeAttribute("aria-busy"), 380);
  } else {
    workspaceEl.removeAttribute("aria-busy");
  }
}

function updateMicChrome(phase) {
  const listening = listeningPhases.has(phase);
  const live = phase === "live";
  if (live) {
    micLabel.textContent = "Stop";
  } else if (listening) {
    micLabel.textContent = "Listening";
  } else if (phase === "stopped") {
    micLabel.textContent = "Start live session";
  } else {
    micLabel.textContent = "Start live session";
  }
  micStrip?.classList.toggle("is-live", live);
  micStrip?.classList.toggle("is-connecting", listening && !live);
  if (phase === "live") {
    statusEl.dataset.live = "true";
  } else {
    delete statusEl.dataset.live;
  }
}

bindMicrophone({
  button: btnMic,
  label: micLabel,
  manageLabel: false,
  onPhase(notice) {
    updateMicChrome(notice.phase);
    let message = notice.message;
    if (notice.phase === "live") {
      message = "Listening…";
    }
    statusEl.textContent = message;
    statusEl.classList.toggle("is-bad", failedPhases.has(notice.phase));
    if (failedPhases.has(notice.phase)) partialEl.textContent = "";
    if (notice.phase === "requesting-permission") {
      transcriptEl.replaceChildren();
      heardDetails.hidden = true;
      partialEl.textContent = "Waiting for speech.";
      heardLive.textContent = "";
      meterEl.style.width = "0%";
      sessionActions.hidden = true;
      setWorkspaceBusy(true);
    }
    if (notice.phase === "live") {
      setWorkspaceBusy(true);
    }
    if (notice.phase === "stopped") {
      sessionActions.hidden = false;
      partialEl.textContent = "Session paused.";
      if (transcriptEl.childElementCount > 0) {
        heardDetails.hidden = false;
      }
    }
    if (listeningPhases.has(notice.phase) && notice.phase !== "stopped") {
      sessionActions.hidden = true;
    }
  },
  onPartial(text) {
    partialEl.textContent = text || "Waiting for speech.";
  },
  onFinal(text) {
    partialEl.textContent = "Waiting for speech.";
    heardLive.textContent = text;
    const li = document.createElement("li");
    li.textContent = text;
    transcriptEl.appendChild(li);
    transcriptEl.scrollTop = transcriptEl.scrollHeight;
  },
  onLevel(rms) {
    const width = Math.max(0, Math.min(100, Math.round(rms * 280)));
    meterEl.style.width = `${width}%`;
  },
  onSnapshot(snapshot) {
    workspace.applySnapshot(snapshot);
  },
});

btnRecordAgain?.addEventListener("click", () => {
  sessionActions.hidden = true;
  micLabel.textContent = "Start live session";
  btnMic?.click();
});

const btnSaveAccount = document.getElementById("btn-save-account");

btnSaveAccount?.addEventListener("click", async () => {
  const snap = workspace.getLastSnapshot();
  if (!snap?.pages?.length) {
    statusEl.textContent = "Nothing to save yet. Speak a checkable claim first.";
    return;
  }
  const params = new URLSearchParams(location.search);
  const title = params.get("name")?.trim() || "live-session";
  statusEl.textContent = "Saving to your account…";
  statusEl.classList.remove("is-bad");
  try {
    const res = await saveSnapshotToAccount(snap, title);
    if (res) {
      statusEl.textContent = "Saved to your account. Open My sessions to browse it.";
    }
  } catch (err) {
    statusEl.textContent = err instanceof Error ? err.message : "Could not save.";
    statusEl.classList.add("is-bad");
  }
});

btnDownload?.addEventListener("click", () => {
  const snap = workspace.getLastSnapshot();
  if (!snap?.pages?.length) {
    statusEl.textContent = "Nothing to download yet. Speak a checkable claim first.";
    return;
  }
  const params = new URLSearchParams(location.search);
  const title = params.get("name")?.trim() || "live-session";
  const payload = {
    exportedAt: new Date().toISOString(),
    title,
    pages: snap.pages,
    timeline: snap.timeline,
    meta: {
      pagesCreated: snap.pagesCreated,
      pagesUpdated: snap.pagesUpdated,
      researchRequests: snap.researchRequests,
    },
  };
  const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${title.replace(/[^\w.-]+/g, "-")}-snapshot.json`;
  a.click();
  URL.revokeObjectURL(url);
});