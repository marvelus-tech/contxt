import { bindMicrophone } from "./mic.js";
import { createInsightWorkspace } from "./insight-workspace.js";
import { saveSnapshotToAccount } from "./record-save.js";
import {
  enrichPagePresentation,
  enqueuePageEnrichment,
  extractDatapointsForPage,
} from "./topic-presentation.js";

const partialEl = document.getElementById("partial");
const heardNow = document.getElementById("heard-now");
const heardLive = document.getElementById("heard-live");
const transcriptEl = document.getElementById("transcript");
const levelMeter = document.getElementById("record-level-meter");
const spectrumRoot = document.getElementById("record-spectrum");
const spectrumCols = document.getElementById("record-spectrum-cols");

const BAND_COUNT = 20;
const SEGMENTS = 12;
const bandState = [];

function initSpectrum() {
  if (!spectrumCols) return;
  spectrumCols.replaceChildren();
  bandState.length = 0;
  for (let i = 0; i < BAND_COUNT; i += 1) {
    const col = document.createElement("div");
    col.className = "record-spectrum__col";
    col.setAttribute("aria-hidden", "true");

    const peak = document.createElement("span");
    peak.className = "record-spectrum__peak";
    col.appendChild(peak);

    const stack = document.createElement("div");
    stack.className = "record-spectrum__stack";
    const segs = [];
    for (let s = 0; s < SEGMENTS; s += 1) {
      const seg = document.createElement("span");
      seg.className = "record-spectrum__seg";
      stack.appendChild(seg);
      segs.push(seg);
    }
    col.appendChild(stack);
    spectrumCols.appendChild(col);

    bandState.push({
      lit: 0,
      peak: 0,
      jitter: 0.85 + ((i * 17) % 31) / 100,
      peakEl: peak,
      segs,
    });
  }
}

initSpectrum();

const statusEl = document.getElementById("mic-status");
const heardDetails = document.getElementById("heard-details");
const sessionActions = document.getElementById("session-actions");
const btnRecordAgain = document.getElementById("btn-record-again");
const btnDownload = document.getElementById("btn-download-snapshot");
const micLabel = document.getElementById("mic-label");
const btnMic = document.getElementById("btn-mic");
const btnRecordStop = document.getElementById("btn-record-stop");
const btnRecordPause = document.getElementById("btn-record-pause");
const recordTimer = document.getElementById("record-timer");
const sessionMeta = document.getElementById("session-meta");
const workspaceEl = document.getElementById("workspace");
const recordDock = document.querySelector(".record-dock");
const speechTeaser = document.getElementById("speech-teaser");

let timerAccumulatedMs = 0;
let timerStartedAt = null;
let timerInterval = null;

function formatElapsed(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function elapsedMs() {
  let ms = timerAccumulatedMs;
  if (timerStartedAt != null) ms += Date.now() - timerStartedAt;
  return ms;
}

function paintTimer() {
  if (!recordTimer) return;
  recordTimer.textContent = formatElapsed(elapsedMs());
}

function startTimerTick() {
  if (timerInterval != null) return;
  timerInterval = window.setInterval(paintTimer, 250);
}

function stopTimerTick() {
  if (timerInterval == null) return;
  window.clearInterval(timerInterval);
  timerInterval = null;
}

function resumeTimerClock() {
  if (timerStartedAt == null) timerStartedAt = Date.now();
  startTimerTick();
  paintTimer();
}

function freezeTimerClock() {
  if (timerStartedAt != null) {
    timerAccumulatedMs += Date.now() - timerStartedAt;
    timerStartedAt = null;
  }
  stopTimerTick();
  paintTimer();
}

function resetTimerClock() {
  timerAccumulatedMs = 0;
  timerStartedAt = null;
  stopTimerTick();
  if (recordTimer) recordTimer.textContent = "00:00:00";
}

const TEASER_MAX = 96;

function truncateTeaser(text) {
  const t = String(text ?? "").trim();
  if (t.length <= TEASER_MAX) return t;
  return `${t.slice(0, TEASER_MAX - 1).trimEnd()}…`;
}

function isRecordLive() {
  return (
    recordDock?.classList.contains("is-live") === true &&
    recordDock?.classList.contains("is-paused") !== true
  );
}

const heardNowSep = document.querySelector(".heard-now-sep");

function setHeardNow(text) {
  if (!heardNow) return;
  const trimmed = String(text ?? "").trim();
  if (!isRecordLive() || !trimmed) {
    heardNow.hidden = true;
    heardNow.textContent = "";
    if (heardNowSep) heardNowSep.hidden = true;
    return;
  }
  heardNow.hidden = false;
  heardNow.textContent = truncateTeaser(trimmed);
  if (heardNowSep) heardNowSep.hidden = false;
}

let lastPartialForWorkspace = "";

function liveWorkspaceContext() {
  return {
    partialText: lastPartialForWorkspace,
    isLive: isRecordLive(),
  };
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

function setRecordLabel(phase) {
  if (!btnMic) return;
  if (phase === "live" || phase === "connecting" || phase === "reconnecting") {
    btnMic.setAttribute("aria-label", "Listening");
    micLabel.textContent = "Listening";
  } else if (phase === "paused") {
    btnMic.setAttribute("aria-label", "Resume live session");
    micLabel.textContent = "Resume live session";
  } else {
    btnMic.setAttribute("aria-label", "Start live session");
    micLabel.textContent = "Start live session";
  }
}

function updatePauseChrome(paused) {
  if (!btnRecordPause) return;
  btnRecordPause.setAttribute("aria-label", paused ? "Resume recording" : "Pause recording");
  const label = btnRecordPause.querySelector(".record-transport-btn__text");
  if (label) label.textContent = paused ? "Resume" : "Pause";
  const glyph = btnRecordPause.querySelector(".record-transport-btn__glyph--pause");
  glyph?.classList.toggle("record-transport-btn__glyph--play", paused);
}

function applyBandLit(band, litCount) {
  const lit = Math.max(0, Math.min(SEGMENTS, Math.round(litCount)));
  band.lit = lit;
  for (let s = 0; s < SEGMENTS; s += 1) {
    band.segs[s].classList.toggle("is-on", s < lit);
  }
}

function updatePeakDisplay(band, peakLit) {
  const show = peakLit > band.lit ? 1 : peakLit >= 1 ? 0.85 : 0;
  band.peakEl.style.setProperty("--peak-lit", String(show));
}

function updateSpectrum(level) {
  if (!spectrumRoot || !bandState.length) return;
  const target = Math.max(0, Math.min(100, level));
  const center = (BAND_COUNT - 1) / 2;

  for (let i = 0; i < BAND_COUNT; i += 1) {
    const band = bandState[i];
    const dist = Math.abs(i - center) / center;
    const shape = 1 - dist * 0.55;
    const wobble = Math.sin(Date.now() / 90 + i * 0.7) * 0.12;
    const want01 = (target / 100) * shape * band.jitter + wobble * (target / 100);
    let lit = Math.round(want01 * SEGMENTS);
    lit = Math.max(band.lit * 0.55 | 0, lit);
    if (target < 4) lit = Math.min(lit, 1);
    applyBandLit(band, lit);

    band.peak = Math.max(band.peak * 0.92, lit);
    updatePeakDisplay(band, band.peak);
  }

  spectrumRoot.setAttribute("aria-valuenow", String(Math.round(target)));
  recordDock?.classList.toggle("is-metering", target > 5);
}

function resetSpectrum() {
  for (const band of bandState) {
    band.lit = 0;
    band.peak = 0;
    applyBandLit(band, 0);
    updatePeakDisplay(band, 0);
  }
  spectrumRoot?.setAttribute("aria-valuenow", "0");
  recordDock?.classList.remove("is-metering");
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
  { mode: "live", presentation: true },
);

function schedulePresentationEnrichment(snapshot) {
  for (const page of snapshot?.pages ?? []) {
    const factCount = page.facts?.length ?? 0;
    if (factCount === 0) continue;
  const hasPresentation =
      page.presentation?.imageStatus === "ready" ||
      page.presentation?.imageStatus === "miss";
    if (hasPresentation && (page.presentation?.datapoints?.length ?? 0) > 0) continue;
    if (!page.presentation?.datapoints?.length) {
      workspace.patchPagePresentation(page.id, {
        datapoints: extractDatapointsForPage(page),
        imageStatus: page.presentation?.heroImageUrl ? "ready" : "loading",
      });
    } else if (!hasPresentation) {
      workspace.patchPagePresentation(page.id, { imageStatus: "loading" });
    }
    enqueuePageEnrichment(page.id, async (signal) => {
      const presentation = await enrichPagePresentation(page, { signal });
      workspace.patchPagePresentation(page.id, presentation);
    }).catch(() => {
      workspace.patchPagePresentation(page.id, {
        imageStatus: "miss",
        datapoints: extractDatapointsForPage(page),
      });
    });
  }
}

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
  const paused = phase === "paused";
  const transportLive = live || paused;
  setRecordLabel(phase);
  recordDock?.classList.toggle("is-live", live);
  recordDock?.classList.toggle("is-transport-live", transportLive);
  recordDock?.classList.toggle("is-paused", paused);
  recordDock?.classList.toggle("is-connecting", listening && !live && !paused);
  updatePauseChrome(paused);
  if (live) {
    resumeTimerClock();
  } else if (paused) {
    freezeTimerClock();
  } else if (phase === "stopped" || phase === "idle") {
    resetTimerClock();
  }
  if (live) {
    statusEl.dataset.live = "true";
  } else {
    delete statusEl.dataset.live;
  }
}

bindMicrophone({
  button: btnMic,
  stopButton: btnRecordStop,
  pauseButton: btnRecordPause,
  label: micLabel,
  manageLabel: false,
  onPhase(notice) {
    updateMicChrome(notice.phase);
    let message = notice.message;
    if (notice.phase === "live") {
      message = "Listening";
    }
    statusEl.textContent = message;
    statusEl.classList.toggle("is-bad", failedPhases.has(notice.phase));
    if (failedPhases.has(notice.phase)) {
      resetTimerClock();
      setSpeechTeaser("");
      setHeardNow("");
      workspace.updateLiveContext({ partialText: "", isLive: false });
      partialEl.textContent = "";
    }
    if (notice.phase === "requesting-permission") {
      resetTimerClock();
      transcriptEl.replaceChildren();
      heardDetails.hidden = true;
      partialEl.textContent = "Waiting for speech.";
      setSpeechTeaser("Listening…");
      heardLive.textContent = "";
      setHeardNow("");
      workspace.updateLiveContext({ partialText: "", isLive: false });
      if (levelMeter) levelMeter.style.strokeDashoffset = "100";
      resetSpectrum();
      sessionActions.hidden = true;
      setWorkspaceBusy(true);
    }
    if (notice.phase === "live") {
      setSpeechTeaser("");
      setHeardNow("");
      workspace.updateLiveContext({ partialText: "", isLive: true });
      setWorkspaceBusy(true);
    }
    if (notice.phase === "stopped") {
      sessionActions.hidden = false;
      partialEl.textContent = "Session paused.";
      setSpeechTeaser("");
      setHeardNow("");
      workspace.updateLiveContext({ partialText: "", isLive: false });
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
    lastPartialForWorkspace = text ? String(text).trim() : "";
    if (text) {
      setSpeechTeaser(text);
      setHeardNow(text);
      workspace.updateLiveContext({ partialText: lastPartialForWorkspace, isLive: isRecordLive() });
    } else if (isRecordLive()) {
      setSpeechTeaser("");
      setHeardNow("");
      workspace.updateLiveContext({ partialText: "", isLive: true });
    } else {
      setSpeechTeaser("Listening…");
      setHeardNow("");
      workspace.updateLiveContext({ partialText: "", isLive: false });
    }
  },
  onFinal(text) {
    partialEl.textContent = "Waiting for speech.";
    lastPartialForWorkspace = "";
    setSpeechTeaser(isRecordLive() ? "" : "Listening…");
    setHeardNow("");
    workspace.updateLiveContext({ partialText: "", isLive: isRecordLive() });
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
    updateSpectrum(level);
  },
  onSnapshot(snapshot) {
    workspace.applySnapshot(snapshot, liveWorkspaceContext());
    schedulePresentationEnrichment(snapshot);
  },
});

btnRecordAgain?.addEventListener("click", () => {
  sessionActions.hidden = true;
  setRecordLabel("stopped");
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