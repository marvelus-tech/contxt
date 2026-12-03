import { bindMicrophone } from "./mic.js";
import { createInsightWorkspace } from "./insight-workspace.js";
import { saveSnapshotToAccount } from "./record-save.js";

const partialEl = document.getElementById("partial");
const heardLive = document.getElementById("heard-live");
const transcriptEl = document.getElementById("transcript");
const levelMeter = document.getElementById("record-level-meter");
const levelBars = document.getElementById("record-level-bars");
const BAR_COUNT = 16;
const barHeights = Array(BAR_COUNT).fill(0);

function initLevelBars() {
  if (!levelBars) return;
  levelBars.replaceChildren();
  for (let i = 0; i < BAR_COUNT; i += 1) {
    const bar = document.createElement("span");
    bar.className = "record-dock__bar";
    bar.style.setProperty("--bar-h", "12%");
    levelBars.appendChild(bar);
  }
}

initLevelBars();
const statusEl = document.getElementById("mic-status");
const heardDetails = document.getElementById("heard-details");
const sessionActions = document.getElementById("session-actions");
const btnRecordAgain = document.getElementById("btn-record-again");
const btnDownload = document.getElementById("btn-download-snapshot");
const micLabel = document.getElementById("mic-label");
const btnMic = document.getElementById("btn-mic");
const sessionMeta = document.getElementById("session-meta");
const workspaceEl = document.getElementById("workspace");
const recordDock = document.querySelector(".record-dock");
const speechTeaser = document.getElementById("speech-teaser");

const TEASER_MAX = 96;

function truncateTeaser(text) {
  const t = String(text ?? "").trim();
  if (t.length <= TEASER_MAX) return t;
  return `${t.slice(0, TEASER_MAX - 1).trimEnd()}…`;
}

function setSpeechTeaser(text) {
  const trimmed = String(text ?? "").trim();
  if (!speechTeaser) return;
  if (!trimmed || trimmed === "Waiting for speech.") {
    speechTeaser.hidden = true;
    speechTeaser.textContent = "";
    return;
  }
  speechTeaser.hidden = false;
  speechTeaser.textContent = truncateTeaser(trimmed);
}

function setRecordLabel(pressed, phase) {
  if (!btnMic) return;
  if (pressed) {
    btnMic.setAttribute("aria-label", "Stop live session");
    micLabel.textContent = "Stop live session";
  } else if (phase === "live" || phase === "connecting" || phase === "reconnecting") {
    btnMic.setAttribute("aria-label", "Listening");
    micLabel.textContent = "Listening";
  } else {
    btnMic.setAttribute("aria-label", "Start live session");
    micLabel.textContent = "Start live session";
  }
}

function updateBarMeter(level) {
  if (!levelBars) return;
  const bars = levelBars.querySelectorAll(".record-dock__bar");
  const target = Math.max(8, Math.min(100, level));
  const slice = target / BAR_COUNT;
  for (let i = 0; i < BAR_COUNT; i += 1) {
    const want = Math.min(100, Math.max(0, target - slice * (BAR_COUNT - 1 - i)));
    barHeights[i] = Math.max(barHeights[i] * 0.72, want);
    const el = bars[i];
    if (el) el.style.setProperty("--bar-h", `${barHeights[i].toFixed(1)}%`);
  }
  levelBars.setAttribute("aria-valuenow", String(Math.round(target)));
  recordDock?.classList.toggle("is-metering", target > 6);
}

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
    btnTimeline: document.getElementById("btn-timeline"),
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
  setRecordLabel(btnMic?.getAttribute("aria-pressed") === "true", phase);
  if (live) setRecordLabel(true, phase);
  recordDock?.classList.toggle("is-live", live);
  recordDock?.classList.toggle("is-connecting", listening && !live);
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
    if (failedPhases.has(notice.phase)) {
      setSpeechTeaser("");
      partialEl.textContent = "";
    }
    if (notice.phase === "requesting-permission") {
      transcriptEl.replaceChildren();
      heardDetails.hidden = true;
      partialEl.textContent = "Waiting for speech.";
      setSpeechTeaser("Listening…");
      heardLive.textContent = "";
      if (levelMeter) levelMeter.style.strokeDashoffset = "100";
      barHeights.fill(0);
      updateBarMeter(0);
      sessionActions.hidden = true;
      setWorkspaceBusy(true);
    }
    if (notice.phase === "live") {
      setSpeechTeaser("Listening…");
      setWorkspaceBusy(true);
    }
    if (notice.phase === "stopped") {
      sessionActions.hidden = false;
      partialEl.textContent = "Session paused.";
      setSpeechTeaser("");
      if (transcriptEl.childElementCount > 0) {
        heardDetails.hidden = false;
      }
    }
    if (listeningPhases.has(notice.phase) && notice.phase !== "stopped") {
      sessionActions.hidden = true;
    }
  },
  onPartial(text) {
    const line = text || "Waiting for speech.";
    partialEl.textContent = line;
    setSpeechTeaser(text ? text : "Listening…");
  },
  onFinal(text) {
    partialEl.textContent = "Waiting for speech.";
    setSpeechTeaser("Listening…");
    heardLive.textContent = text;
    const li = document.createElement("li");
    li.textContent = text;
    transcriptEl.appendChild(li);
    transcriptEl.scrollTop = transcriptEl.scrollHeight;
  },
  onLevel(rms) {
    const level = Math.max(0, Math.min(100, Math.round(rms * 280)));
    if (levelMeter) {
      const dash = 100 - level * 0.92;
      levelMeter.style.strokeDashoffset = String(dash);
    }
    updateBarMeter(level);
  },
  onSnapshot(snapshot) {
    workspace.applySnapshot(snapshot);
  },
});

btnMic?.addEventListener("click", () => {
  const pressed = btnMic.getAttribute("aria-pressed") === "true";
  setRecordLabel(pressed, pressed ? "live" : "stopped");
});

btnRecordAgain?.addEventListener("click", () => {
  sessionActions.hidden = true;
  setRecordLabel(false, "stopped");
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