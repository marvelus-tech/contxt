import { mountAccountChip } from "../account-chip.js";
import { ensureSignedIn } from "../auth-gate.js";
import { apiFetch, createAuthenticatedFetch, loadApiConfig } from "./api-client.js";
import { bindMicrophone } from "./mic.js";
import { bindAudioFile } from "./file-audio.js";

const recordReturn = `${location.pathname}${location.search}`;
await ensureSignedIn({
  apiConfigPath: "./api-config.json",
  signInPath: "../../app/index.html",
  returnPath: recordReturn,
});
await mountAccountChip({
  apiConfigPath: "./api-config.json",
  signInPath: "../../app/index.html",
  sessionsHref: "../../sessions/",
});
const recordApiConfig = await loadApiConfig();
import { repairCitationFactsInPages } from "./fact-repair.js";
import { createInsightWorkspace } from "./insight-workspace.js";
import { createShareLink, saveSnapshotToAccount } from "./record-save.js";
import {
  enrichPagePresentation,
  enqueuePageEnrichment,
  extractDatapointsForPage,
} from "./topic-presentation.js";
import { mountTranscriptPanel } from "./transcript-panel.js";

const partialEl = document.getElementById("partial");
const heardNow = document.getElementById("heard-now");
const heardLive = document.getElementById("heard-live");
const transcriptEl = document.getElementById("transcript");
const transcriptPanel = document.getElementById("record-transcript-panel");
const transcriptEmpty = document.getElementById("transcript-empty");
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
      segs,
      col,
    });
  }
}

initSpectrum();

const statusEl = document.getElementById("mic-status");
const sessionActions = document.getElementById("session-actions");
const btnRecordAgain = document.getElementById("btn-record-again");
const btnDownload = document.getElementById("btn-download-snapshot");
const micLabel = document.getElementById("mic-label");
const btnMic = document.getElementById("btn-mic");
const btnPlayAudio = document.getElementById("btn-play-audio");
const audioFileInput = document.getElementById("audio-file");
const micUnavailable = btnMic?.disabled === true;
const btnRecordStop = document.getElementById("btn-record-stop");
const btnRecordPause = document.getElementById("btn-record-pause");
const recordTimerEl = document.getElementById("record-timer");
const recordTimerValue = recordTimerEl?.querySelector(".record-timer__value");
const recordTimerPhase = document.getElementById("record-timer-phase");
const sessionMeta = document.getElementById("session-meta");
const dockStatus = document.getElementById("record-dock-status");
const workspaceEl = document.getElementById("workspace");
const recordDock = document.querySelector(".record-dock");
const recordLayout = document.querySelector(".record-layout");
const speechTeaser = document.getElementById("speech-teaser");
const recordCoach = document.getElementById("record-coach");
const btnDismissCoach = document.getElementById("btn-dismiss-coach");
const sessionOutcomeStats = document.getElementById("session-outcome-stats");
const sessionShareRow = document.getElementById("session-share-row");
const btnCopyShare = document.getElementById("btn-copy-share");

const COACH_KEY = "cntxt_record_coach_dismissed_v1";
let lastSavedSessionId = null;

function initRecordCoach() {
  if (!recordCoach) return;
  try {
    if (localStorage.getItem(COACH_KEY) === "1") return;
  } catch {
    /* ignore */
  }
  recordCoach.hidden = false;
  document.getElementById("btn-timeline")?.setAttribute("hidden", "");
}

function dismissRecordCoach() {
  if (recordCoach) recordCoach.hidden = true;
  document.getElementById("btn-timeline")?.removeAttribute("hidden");
  try {
    localStorage.setItem(COACH_KEY, "1");
  } catch {
    /* ignore */
  }
}

btnDismissCoach?.addEventListener("click", dismissRecordCoach);
initRecordCoach();

const recordRail = document.getElementById("record-rail");
const btnTimeline = document.getElementById("btn-timeline");
const transcriptUi = mountTranscriptPanel({
  trigger: document.getElementById("btn-transcript"),
  sourceList: document.getElementById("transcript"),
  mode: "live",
});

function syncRecordRail() {
  const moments = btnTimeline?.getAttribute("aria-expanded") === "true";
  recordRail?.classList.toggle("is-moments", moments);
  document.body.classList.toggle("topics-open", moments);
  btnTimeline?.classList.toggle("is-on", true);
  btnTimeline?.setAttribute("aria-selected", "true");
}

btnTimeline?.addEventListener("click", () => {
  window.setTimeout(syncRecordRail, 0);
});
document.getElementById("btn-close-moments")?.addEventListener("click", () => {
  window.setTimeout(syncRecordRail, 0);
});
syncRecordRail();

function renderSessionOutcome(snapshot) {
  if (!sessionOutcomeStats || !snapshot) return;
  const pages = snapshot.pages ?? [];
  const withFacts = pages.filter((p) => (p.facts?.length ?? 0) > 0);
  const lookups =
    Number(snapshot.researchRequests ?? 0) + Number(snapshot.researchCacheHits ?? 0);
  const skipped = (snapshot.timeline ?? []).filter((e) =>
    ["claim-not-checkable", "research-no-relevant-hit", "research-skipped-empty-query"].includes(
      e.type,
    ),
  ).length;
  sessionOutcomeStats.replaceChildren();
  const rows = [
    ["Cited topics", String(withFacts.length)],
    ["Topics", String(pages.length)],
    ["Lookups", String(lookups)],
    ["Skipped claims", String(skipped)],
  ];
  for (const [label, value] of rows) {
    const row = document.createElement("div");
    row.className = "session-outcome__stat";
    const labelEl = document.createElement("span");
    labelEl.className = "session-outcome__label";
    labelEl.textContent = label;
    const valueEl = document.createElement("span");
    valueEl.className = "session-outcome__value";
    valueEl.textContent = value;
    row.append(labelEl, valueEl);
    sessionOutcomeStats.appendChild(row);
  }
}

let timerElapsedMs = 0;
let timerAnchorMs = 0;
let timerRaf = 0;
let lastMicPhase = "idle";
let resumeArmPending = false;
let stopPending = false;

function formatElapsed(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function paintTimer() {
  if (!recordTimerValue) return;
  let ms = timerElapsedMs;
  if (timerAnchorMs > 0) ms += performance.now() - timerAnchorMs;
  recordTimerValue.textContent = formatElapsed(ms);
}

function startTimer() {
  if (timerAnchorMs > 0) return;
  timerAnchorMs = performance.now();
  const tick = () => {
    paintTimer();
    if (timerAnchorMs > 0) timerRaf = requestAnimationFrame(tick);
  };
  cancelAnimationFrame(timerRaf);
  timerRaf = requestAnimationFrame(tick);
}

function pauseTimer() {
  if (timerAnchorMs > 0) {
    timerElapsedMs += performance.now() - timerAnchorMs;
    timerAnchorMs = 0;
  }
  cancelAnimationFrame(timerRaf);
  paintTimer();
}

function resetTimer() {
  pauseTimer();
  timerElapsedMs = 0;
  paintTimer();
}

function setStopTransport(stopping) {
  if (!btnRecordStop) return;
  const labelEl = btnRecordStop.querySelector(".record-transport-btn__text");
  btnRecordStop.disabled = stopping;
  btnRecordStop.toggleAttribute("aria-busy", stopping);
  btnRecordStop.setAttribute("aria-label", stopping ? "Stopping recording" : "Stop recording");
  if (labelEl) labelEl.textContent = stopping ? "Stopping…" : "Stop";
}

function updatePauseTransport(phase) {
  if (!btnRecordPause) return;
  const labelEl = btnRecordPause.querySelector(".record-transport-btn__text");
  const glyph = btnRecordPause.querySelector(".record-transport-btn__glyph--pause");
  btnRecordPause.classList.remove("is-arming");
  btnRecordPause.disabled = false;
  btnRecordPause.removeAttribute("aria-busy");

  if (phase === "paused") {
    btnRecordPause.setAttribute("aria-label", "Resume recording");
    if (labelEl) labelEl.textContent = "Resume";
    if (glyph) glyph.hidden = false;
    return;
  }
  // Reconnecting is a connection status, not a pause action. Keep Pause usable.
  if (phase === "live" || phase === "reconnecting") {
    btnRecordPause.setAttribute("aria-label", "Pause recording");
    if (labelEl) labelEl.textContent = "Pause";
    if (glyph) glyph.hidden = false;
    return;
  }
  if (resumeArmPending && prepPhases.has(phase)) {
    btnRecordPause.setAttribute("aria-label", "Resuming recording");
    if (labelEl) labelEl.textContent = "Resuming…";
    btnRecordPause.classList.add("is-arming");
    btnRecordPause.disabled = true;
    btnRecordPause.setAttribute("aria-busy", "true");
    if (glyph) glyph.hidden = true;
  }
}

const TEASER_MAX = 96;

function truncateTeaser(text) {
  const t = String(text ?? "").trim();
  if (t.length <= TEASER_MAX) return t;
  return `${t.slice(0, TEASER_MAX - 1).trimEnd()}…`;
}

function isRecordLive() {
  return recordDock?.classList.contains("is-live") === true;
}

function setHeardNow(text) {
  if (!heardNow) return;
  const trimmed = String(text ?? "").trim();
  if (!isRecordLive() || !trimmed) {
    heardNow.hidden = true;
    heardNow.textContent = "";
    return;
  }
  heardNow.hidden = false;
  heardNow.textContent = truncateTeaser(trimmed);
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

const IDLE_LABEL_COPY = {
  idle: "Record",
  "requesting-permission": "Allow microphone",
  connecting: "Connecting…",
  reconnecting: "Reconnecting…",
  stopped: "Start again",
};

function setIdleTransportLabel(phase) {
  if (!btnMic || !micLabel) return;
  let label = IDLE_LABEL_COPY[phase] ?? IDLE_LABEL_COPY.idle;
  if (failedPhases.has(phase)) {
    label = "Start again";
  }
  const starting = phase === "requesting-permission" || phase === "connecting";
  btnMic.disabled = micUnavailable || starting;
  btnMic.toggleAttribute("aria-busy", starting);
  btnMic.setAttribute("aria-label", phase === "idle" || !phase ? "Start recording" : label);
  micLabel.textContent = label;
}

function setTimerPhaseText(phase) {
  if (!recordTimerPhase) return;
  let copy = "";
  if (phase === "reconnecting") copy = "Reconnecting…";
  else if (phase === "paused") copy = "Paused";
  else if (phase === "stopping") copy = "Stopping…";
  recordTimerPhase.hidden = !copy;
  recordTimerPhase.textContent = copy;
}

function setDockStatus(phase) {
  if (!dockStatus) return;
  let copy = "";
  if (phase === "stopped") copy = "Session complete. Save your slides or record again.";
  else if (phase === "saving") copy = "Saving to your account…";
  dockStatus.hidden = !copy;
  dockStatus.textContent = copy;
}

function applyBandLit(band, litCount) {
  const lit = Math.max(0, Math.min(SEGMENTS, Math.round(litCount)));
  band.lit = lit;
  band.col?.style.setProperty("--level", String(lit / SEGMENTS));
  for (let s = 0; s < SEGMENTS; s += 1) {
    band.segs[s].classList.toggle("is-on", s < lit);
  }
}

function updatePeakDisplay(band, peakLit) {
  for (let s = 0; s < SEGMENTS; s += 1) {
    band.segs[s].classList.remove("is-peak");
  }
  const peakRounded = Math.ceil(Math.max(0, peakLit));
  if (peakRounded > band.lit && peakRounded > 0) {
    const idx = Math.min(SEGMENTS - 1, peakRounded - 1);
    band.segs[idx].classList.add("is-peak");
  }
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
    const shaped = Math.sqrt(target / 100);
    const want01 = shaped * shape * band.jitter + wobble * shaped;
    let lit = Math.round(want01 * SEGMENTS);
    lit = Math.max(band.lit * 0.55 | 0, lit);
    if (target < 2) lit = Math.min(lit, 1);
    else lit = Math.max(lit, 2);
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
  { mode: "live", presentation: true, showHeroStats: false },
);

let citationRepairPass = 0;

async function repairSnapshotCitationFacts(snapshot) {
  if (!snapshot?.pages?.length) return;
  const pass = ++citationRepairPass;
  const changed = await repairCitationFactsInPages(snapshot.pages);
  if (changed && pass === citationRepairPass) {
    workspace.applySnapshot(snapshot, liveWorkspaceContext());
    schedulePresentationEnrichment(snapshot);
  }
}

function schedulePresentationEnrichment(snapshot) {
  for (const page of snapshot?.pages ?? []) {
    const factCount = page.facts?.length ?? 0;
    if (factCount === 0) continue;
    const hasPresentation =
      page.presentation?.imageStatus === "ready" ||
      page.presentation?.imageStatus === "miss";
    if (hasPresentation && (page.presentation?.datapoints?.length ?? 0) > 0) continue;
    if (page.presentation?.imageStatus === "retry" && page.presentation?.retryAt > Date.now()) continue;
    if (!page.presentation?.datapoints?.length) {
      workspace.patchPagePresentation(page.id, {
        datapoints: extractDatapointsForPage(page),
        imageStatus: page.presentation?.images?.length || page.presentation?.heroImageUrl ? "ready" : "loading",
      });
    } else if (!hasPresentation) {
      workspace.patchPagePresentation(page.id, { imageStatus: "loading" });
    }
    enqueuePageEnrichment(page.id, async (signal) => {
      const presentation = await enrichPagePresentation(page, { signal });
      if (presentation.imageStatus === "retry") {
        workspace.patchPagePresentation(page.id, { ...presentation, retryAt: Date.now() + 1500 });
        window.setTimeout(() => schedulePresentationEnrichment({ pages: [page] }), 1600);
        return;
      }
      workspace.patchPagePresentation(page.id, presentation);
    }).catch(() => {
      workspace.patchPagePresentation(page.id, {
        imageStatus: "retry",
        retryAt: Date.now() + 1500,
        datapoints: extractDatapointsForPage(page),
      });
      window.setTimeout(() => schedulePresentationEnrichment({ pages: [page] }), 1600);
    });
  }
}

workspace.revealWorkspace();

const failedPhases = new Set(["denied", "no-device", "insecure", "token-missing", "token-error", "error"]);
const listeningPhases = new Set(["live", "connecting", "reconnecting", "requesting-permission"]);
const capturingPhases = new Set(["live", "paused", "connecting", "reconnecting", "requesting-permission"]);
const prepPhases = new Set(["requesting-permission", "connecting", "reconnecting"]);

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
  const capturing = capturingPhases.has(phase);
  const showTransport =
    phase === "live" ||
    phase === "paused" ||
    phase === "reconnecting" ||
    phase === "stopping" ||
    (resumeArmPending && prepPhases.has(phase));
  setIdleTransportLabel(phase);
  setTimerPhaseText(phase);
  setDockStatus(phase);
  recordDock?.classList.toggle("is-live", live);
  recordDock?.classList.toggle("is-paused", paused);
  recordDock?.classList.toggle("is-capturing", capturing || phase === "stopping");
  recordDock?.classList.toggle("is-transport", showTransport);
  recordDock?.classList.toggle("is-connecting", listening && !live && !paused);
  recordLayout?.classList.toggle("is-capturing", capturing || phase === "stopping");
  const postSession = phase === "stopped";
  recordDock?.classList.toggle("is-post-session", postSession);
  recordLayout?.classList.toggle("is-post-session", postSession);
  workspace.updateLiveContext({
    recordPhase: phase || "idle",
    isLive: live,
  });
  if (paused) transcriptUi?.setListening("paused");
  else if (live) transcriptUi?.setListening("listening");
  else transcriptUi?.setListening("idle");
  updatePauseTransport(phase);
  setStopTransport(phase === "stopping" || stopPending);
  if (phase === "live") {
    statusEl.dataset.live = "true";
  } else {
    delete statusEl.dataset.live;
  }
  if (failedPhases.has(phase)) {
    statusEl.classList.add("is-bad", "mic-status--visible");
    if (!statusEl.textContent?.trim() || statusEl.textContent === "Microphone is idle.") {
      statusEl.textContent = "Recording stopped. Tap Record to try again.";
    }
  }
}

function transcriptLinesFromDom() {
  return [...transcriptEl.querySelectorAll("li")]
    .map((node) => node.textContent?.trim())
    .filter(Boolean);
}

const SENTENCE_END_RE = /[.!?]["')\]]?\s*$/;

function syncTranscriptPanel() {
  if (!transcriptEl || !transcriptPanel) return;
  const count = transcriptEl.querySelectorAll("li").length;
  transcriptPanel.classList.toggle("has-lines", count > 0);
  transcriptUi?.refresh();
}

const TRANSCRIPT_ORPHAN_RE =
  /^(?:New|You|The|And|But|So|Well|Now|Okay|Ok|Yes|No|I|We|It|They|He|She)\.$/i;

function appendTranscriptLine(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed || !transcriptEl) return;
  if (TRANSCRIPT_ORPHAN_RE.test(trimmed)) return;
  const items = transcriptEl.querySelectorAll("li");
  const last = items[items.length - 1];
  const prior = last?.textContent?.trim() ?? "";
  if (last && prior && !SENTENCE_END_RE.test(prior)) {
    last.textContent = `${prior} ${trimmed}`.replace(/\s+/g, " ").trim();
    syncTranscriptPanel();
    return;
  }
  const li = document.createElement("li");
  li.textContent = trimmed;
  transcriptEl.appendChild(li);
  syncTranscriptPanel();
}

function snapshotHasSavableContent(snap) {
  if (!snap) return false;
  if ((snap.pages?.length ?? 0) > 0) return true;
  if ((snap.timeline?.length ?? 0) > 0) return true;
  if (transcriptLinesFromDom().length > 0) return true;
  return false;
}

const KNOWLEDGE_ACTIVE_KEY = "cntxt_active_knowledge_bases";
let activeKnowledgeIds = [];
let knowledgeUserId = "";
let knowledgePickerReady = false;

function knowledgeStorageKey() {
  return knowledgeUserId ? `${KNOWLEDGE_ACTIVE_KEY}:${knowledgeUserId}` : KNOWLEDGE_ACTIVE_KEY;
}

function readActiveKnowledgeIds() {
  if (!knowledgePickerReady) return undefined;
  return activeKnowledgeIds.slice();
}

function writeActiveKnowledgeIds(ids) {
  activeKnowledgeIds = ids;
  try {
    localStorage.setItem(knowledgeStorageKey(), JSON.stringify(ids));
  } catch {
    /* private mode */
  }
}

async function persistKnowledgeChoice(apiBase, bases, enabledIds) {
  const enabled = new Set(enabledIds);
  const disabledIds = bases.map((base) => base.id).filter((id) => !enabled.has(id));
  writeActiveKnowledgeIds(enabledIds);
  try {
    await apiFetch(apiBase, "/api/knowledge/session", {
      method: "PUT",
      body: JSON.stringify({ disabledIds }),
    });
  } catch {
    /* keep the local choice if the account preference cannot be saved */
  }
}

async function mountKnowledgePicker() {
  const list = document.getElementById("record-knowledge-list");
  const help = document.getElementById("record-knowledge-help");
  if (!list) return;
  const apiBase = recordApiConfig.apiBaseUrl?.trim() ?? "";
  if (!apiBase) {
    if (help) help.textContent = "Knowledge bases need the account API on this site.";
    return;
  }
  try {
    const me = await apiFetch(apiBase, "/api/me").catch(() => null);
    knowledgeUserId = me?.user?.id ? String(me.user.id) : "";
    const data = await apiFetch(apiBase, "/api/knowledge-bases");
    const bases = data.knowledgeBases ?? [];
    let enabled = bases.map((base) => base.id);
    try {
      const prefs = await apiFetch(apiBase, "/api/knowledge/session");
      if (Array.isArray(prefs.knowledgeBaseIds)) enabled = prefs.knowledgeBaseIds.map((id) => String(id));
    } catch {
      try {
        const raw = localStorage.getItem(knowledgeStorageKey());
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) enabled = parsed.map((id) => String(id));
        }
      } catch {
        /* default to every knowledge base */
      }
    }
    const active = new Set(enabled);
    writeActiveKnowledgeIds(bases.map((base) => base.id).filter((id) => active.has(id)));
    knowledgePickerReady = true;
    list.replaceChildren();
    if (!bases.length) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.innerHTML = 'No knowledge bases yet. <a href="../../app/settings.html#knowledge">Add a website or PDF</a>.';
      list.appendChild(empty);
      return;
    }
    for (const base of bases) {
      const label = document.createElement("label");
      label.className = "record-knowledge__item";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = base.id;
      input.checked = active.has(base.id);
      input.addEventListener("change", () => {
        const next = [...list.querySelectorAll("input[type=checkbox]:checked")].map((el) => el.value);
        void persistKnowledgeChoice(apiBase, bases, next);
      });
      const text = document.createElement("span");
      text.textContent = base.name;
      label.append(input, text);
      list.appendChild(label);
    }
  } catch {
    knowledgePickerReady = true;
    if (help) help.textContent = "Knowledge bases could not be loaded.";
  }
}

void mountKnowledgePicker();

function reserveDockSpace() {
  const dock = document.querySelector(".record-dock");
  const shell = document.querySelector(".record-shell");
  if (!dock || !shell) return;
  const height = Math.ceil(dock.getBoundingClientRect().height);
  if (height > 0) shell.style.setProperty("--record-dock-h", `${height}px`);
}

reserveDockSpace();
window.addEventListener("resize", reserveDockSpace);

const micUi = {
  researchApiBase: recordApiConfig.apiBaseUrl,
  authenticatedFetch: createAuthenticatedFetch(recordApiConfig.apiBaseUrl),
  getKnowledgeBaseIds: readActiveKnowledgeIds,
  button: btnMic,
  stopButton: btnRecordStop,
  pauseButton: btnRecordPause,
  label: micLabel,
  manageLabel: false,
};

const micControl = bindMicrophone({
  ...micUi,
  researchApiBase: recordApiConfig.apiBaseUrl,
  authenticatedFetch: createAuthenticatedFetch(recordApiConfig.apiBaseUrl),
  getKnowledgeBaseIds: readActiveKnowledgeIds,
  button: btnMic,
  stopButton: btnRecordStop,
  pauseButton: btnRecordPause,
  label: micLabel,
  manageLabel: false,
  onPhase(notice) {
    const phase = notice.phase;
    const priorPhase = lastMicPhase;
    if (phase === "stopped" || phase === "idle" || failedPhases.has(phase)) {
      stopPending = false;
    }
    if (priorPhase === "paused" && prepPhases.has(phase)) {
      resumeArmPending = true;
    }
    if (phase === "live" || phase === "paused" || phase === "stopped" || phase === "idle") {
      resumeArmPending = false;
    }
    if (failedPhases.has(phase)) {
      resumeArmPending = false;
    }
    if (phase === "requesting-permission" && priorPhase !== "paused") {
      resetTimer();
    }
    if (phase === "live") startTimer();
    if (phase === "paused") pauseTimer();
    if (phase === "stopped" || phase === "idle" || failedPhases.has(phase)) {
      pauseTimer();
    }
    updateMicChrome(phase);
    let message = notice.message;
    if (phase === "live") {
      message = "Recording live. Pause or stop from the controls.";
    }
    if (phase === "paused") {
      message = "Recording paused. Tap Resume to continue.";
    }
    if (phase === "denied") {
      message = "Microphone access is blocked. Allow the microphone for this site in the browser address bar, then tap Record again.";
    }
    statusEl.textContent = message;
    const isBad = failedPhases.has(notice.phase);
    statusEl.classList.toggle("is-bad", isBad);
    statusEl.classList.toggle("mic-status--visible", isBad || Boolean(message?.trim()));
    if (failedPhases.has(notice.phase)) {
      setSpeechTeaser("");
      setHeardNow("");
      workspace.updateLiveContext({ partialText: "", isLive: false });
      partialEl.textContent = "";
    }
    if (prepPhases.has(phase)) {
      setSpeechTeaser("");
    }
    if (notice.phase === "requesting-permission") {
      sessionActions.hidden = true;
      setWorkspaceBusy(true);
      if (priorPhase === "paused") {
        partialEl.textContent = "Waiting for speech.";
        workspace.updateLiveContext({ partialText: "", isLive: false });
      } else {
        transcriptEl.replaceChildren();
        syncTranscriptPanel();
        partialEl.textContent = "Waiting for speech.";
        heardLive.textContent = "";
        setHeardNow("");
        workspace.updateLiveContext({ partialText: "", isLive: false });
        if (levelMeter) levelMeter.style.strokeDashoffset = "100";
        resetSpectrum();
      }
    }
    if (notice.phase === "live") {
      setSpeechTeaser("");
      setHeardNow("");
      workspace.updateLiveContext({ partialText: "", isLive: true });
      setWorkspaceBusy(true);
    }
    if (phase === "stopped") {
      sessionActions.hidden = false;
      renderSessionOutcome(workspace.getLastSnapshot());
      dismissRecordCoach();
      const lines = [...transcriptEl.querySelectorAll("li")]
        .map((node) => node.textContent?.trim())
        .filter(Boolean);
      const lastHeard = lines.at(-1) ?? "";
      partialEl.textContent = lastHeard || "Recording stopped.";
      setSpeechTeaser(lastHeard || "Recording stopped.");
      setHeardNow("");
      workspace.updateLiveContext({ partialText: "", isLive: false, recordPhase: "stopped" });
      syncTranscriptPanel();
      sessionActions.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    if (capturingPhases.has(phase)) {
      sessionActions.hidden = true;
    }
    lastMicPhase = phase;
  },
  onPartial(text) {
    const line = text || "Waiting for speech.";
    partialEl.textContent = line;
    lastPartialForWorkspace = text ? String(text).trim() : "";
    if (text) {
      setSpeechTeaser(text);
      setHeardNow(text);
      workspace.updateLiveContext({ partialText: lastPartialForWorkspace, isLive: isRecordLive() });
      transcriptUi?.setPartial(lastPartialForWorkspace);
      transcriptUi?.setListening("hearing");
    } else if (isRecordLive()) {
      setSpeechTeaser("");
      setHeardNow("");
      workspace.updateLiveContext({ partialText: "", isLive: true });
      transcriptUi?.setPartial("");
      transcriptUi?.setListening("listening");
    } else if (resumeArmPending || prepPhases.has(lastMicPhase)) {
      setSpeechTeaser("");
      setHeardNow("");
      workspace.updateLiveContext({ partialText: "", isLive: false });
    } else {
      setSpeechTeaser("");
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
    appendTranscriptLine(text);
    transcriptEl.scrollTop = transcriptEl.scrollHeight;
    transcriptUi?.setPartial("");
    transcriptUi?.refresh();
  },
  onLevel(rms) {
    if (lastMicPhase !== "live") return;
    const level = Math.max(0, Math.min(100, Math.round(Math.sqrt(Math.max(0, rms)) * 280)));
    if (levelMeter) {
      const dash = 100 - level * 0.92;
      levelMeter.style.strokeDashoffset = String(dash);
    }
    updateSpectrum(level);
  },
  onSnapshot(snapshot) {
    workspace.applySnapshot(snapshot, liveWorkspaceContext());
    void repairSnapshotCitationFacts(snapshot).finally(() => {
      schedulePresentationEnrichment(snapshot);
    });
  },
});

const fileControl = bindAudioFile({
  ...micUi,
  button: btnPlayAudio,
  fileInput: audioFileInput,
  onPhase(notice) {
    if (notice.phase === "connecting") {
      btnMic.disabled = true;
      resetTimer();
    }
    if (notice.phase === "live") startTimer();
    if (notice.phase === "paused") pauseTimer();
    // File stop and natural end must clear the shared Stop latch. The mic
    // callback is the only other place that resets it.
    if (notice.phase === "stopped" || notice.phase === "idle" || failedPhases.has(notice.phase)) {
      stopPending = false;
      setStopTransport(false);
      pauseTimer();
      btnMic.disabled = false;
    }
    updateMicChrome(notice.phase === "connecting" ? "connecting" : notice.phase);
    statusEl.textContent = notice.phase === "live" ? "Playing the audio file." : notice.message;
    if (notice.phase === "stopped") {
      sessionActions.hidden = false;
      renderSessionOutcome(workspace.getLastSnapshot());
      workspace.updateLiveContext({ partialText: "", isLive: false, recordPhase: "stopped" });
    }
    if (notice.phase === "live" || notice.phase === "paused" || notice.phase === "connecting") {
      sessionActions.hidden = true;
      workspace.updateLiveContext({ isLive: notice.phase === "live" });
    }
    lastMicPhase = notice.phase;
    reserveDockSpace();
  },
  onPartial(text) {
    partialEl.textContent = text || "Waiting for speech.";
    if (text) {
      setSpeechTeaser(text);
      setHeardNow(text);
    }
  },
  onFinal(text) {
    appendTranscriptLine(text);
    heardLive.textContent = text;
  },
  onLevel(rms) {
    const level = Math.max(0, Math.min(100, Math.round(Math.sqrt(Math.max(0, rms)) * 280)));
    updateSpectrum(level);
  },
  onSnapshot(snapshot) {
    workspace.applySnapshot(snapshot, liveWorkspaceContext());
    void repairSnapshotCitationFacts(snapshot).finally(() => {
      schedulePresentationEnrichment(snapshot);
    });
  },
});

window.__cntxtStartFileSession = async (audioUrl) => {
  if (!audioUrl) return { ok: false, error: "audioUrl is required." };
  await fileControl.startFromUrl(audioUrl);
  return { ok: true };
};

paintTimer();
setIdleTransportLabel("idle");
setDockStatus("idle");

window.addEventListener("cntxt-record-phase", (event) => {
  if (typeof event.detail === "string") updateMicChrome(event.detail);
});

btnRecordStop?.addEventListener("click", () => {
  if (stopPending) return;
  stopPending = true;
  setStopTransport(true);
  workspace.updateLiveContext({ recordPhase: "stopping", isLive: false });
  setTimerPhaseText("stopping");
  // File stop can finish before this listener runs. Clear the latch if nothing
  // is still capturing, including after the file ends on its own.
  queueMicrotask(() => {
    if (!stopPending) return;
    if (fileControl.isActive()) return;
    if (lastMicPhase === "live" || lastMicPhase === "paused" || lastMicPhase === "connecting" || lastMicPhase === "reconnecting" || lastMicPhase === "stopping") {
      return;
    }
    stopPending = false;
    setStopTransport(false);
  });
});

btnRecordAgain?.addEventListener("click", () => {
  sessionActions.hidden = true;
  resetTimer();
  workspace.updateLiveContext({ recordPhase: "idle", isLive: false });
  void micControl.start();
});

const btnSaveAccount = document.getElementById("btn-save-account");

btnSaveAccount?.addEventListener("click", async () => {
  const snap = workspace.getLastSnapshot();
  if (!snapshotHasSavableContent(snap)) {
    statusEl.textContent = "Nothing to save yet. Record some speech first.";
    return;
  }
  const transcript = transcriptLinesFromDom();
  const params = new URLSearchParams(location.search);
  const title = params.get("name")?.trim() || "live-session";
  statusEl.textContent = "Saving to your account…";
  statusEl.classList.remove("is-bad");
  const saveLabel = btnSaveAccount.textContent;
  btnSaveAccount.disabled = true;
  btnSaveAccount.setAttribute("aria-busy", "true");
  btnSaveAccount.textContent = "Saving…";
  workspace.updateLiveContext({ recordPhase: "saving", isLive: false });
  setDockStatus("saving");
  try {
    const res = await saveSnapshotToAccount(snap, title, transcript);
    if (res?.session?.id) {
      lastSavedSessionId = res.session.id;
      statusEl.textContent = "Saved to your account. Open Sessions to browse it.";
      if (sessionShareRow) sessionShareRow.hidden = false;
    } else if (res) {
      statusEl.textContent = "Saved to your account. Open Sessions to browse it.";
    }
  } catch (err) {
    statusEl.textContent = err instanceof Error ? err.message : "Could not save.";
    statusEl.classList.add("is-bad");
  } finally {
    btnSaveAccount.disabled = false;
    btnSaveAccount.removeAttribute("aria-busy");
    btnSaveAccount.textContent = saveLabel || "Save to my account";
    workspace.updateLiveContext({ recordPhase: "stopped", isLive: false });
    setDockStatus("stopped");
  }
});

btnCopyShare?.addEventListener("click", async () => {
  if (!lastSavedSessionId) {
    statusEl.textContent = "Save to your account first to get a share link.";
    return;
  }
  try {
    const link = await createShareLink(lastSavedSessionId);
    if (!link) return;
    await navigator.clipboard.writeText(link);
    statusEl.textContent = "Share link copied. Anyone with the link can view this session.";
  } catch (err) {
    statusEl.textContent = err instanceof Error ? err.message : "Could not create share link.";
    statusEl.classList.add("is-bad");
  }
});

btnDownload?.addEventListener("click", () => {
  const snap = workspace.getLastSnapshot();
  if (!snapshotHasSavableContent(snap)) {
    statusEl.textContent = "Nothing to download yet. Record some speech first.";
    return;
  }
  const transcript = transcriptLinesFromDom();
  const params = new URLSearchParams(location.search);
  const title = params.get("name")?.trim() || "live-session";
  const payload = {
    exportedAt: new Date().toISOString(),
    title,
    pages: snap.pages,
    timeline: snap.timeline,
    transcript,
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