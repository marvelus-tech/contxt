import {
  bindFetch,
  browserListenProtocols,
  createMicrophonePipeline,
  deepgramBrowserListenUrl,
  describeMicFailure,
  downsampleBox,
  floatToInt16,
  isSafeTokenUrl,
  micNotice,
  readDeepgramListenEvent,
} from "./mic-engine.js";

const ACTIVE = new Set(["connecting", "live", "reconnecting", "paused"]);

async function resolveTokenUrl() {
  let configured = "";
  try {
    const response = await fetch("mic-config.json", { cache: "no-store" });
    if (response.ok) {
      const body = await response.json();
      configured = typeof body.tokenUrl === "string" ? body.tokenUrl.trim() : "";
    }
  } catch {
    configured = "";
  }
  if (configured) {
    if (!isSafeTokenUrl(configured)) {
      const error = new Error("unsafe token url");
      error.phase = "token-missing";
      throw error;
    }
    return configured;
  }
  return new URL("/api/mic/token", location.origin).href;
}

async function fetchAccessToken(tokenUrl) {
  const response = await fetch(tokenUrl, {
    method: "GET",
    cache: "no-store",
    headers: { accept: "application/json" },
  });
  if (response.status === 404) {
    const error = new Error("missing");
    error.phase = "token-missing";
    throw error;
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || typeof body.access_token !== "string") {
    const error = new Error("token");
    error.phase = "token-error";
    throw error;
  }
  return body.access_token;
}

function pipelineForUi(ui) {
  const researchApiBase = typeof ui.researchApiBase === "string" ? ui.researchApiBase.trim() : "";
  const inner = typeof ui.authenticatedFetch === "function" ? ui.authenticatedFetch : globalThis.fetch.bind(globalThis);
  return createMicrophonePipeline(bindFetch(inner), {
    ...(researchApiBase ? { researchApiBase } : {}),
    ...(typeof ui.getKnowledgeBaseIds === "function" ? { getKnowledgeBaseIds: ui.getKnowledgeBaseIds } : {}),
  });
}

/**
 * Play a local audio file through the same Deepgram and research path as the mic.
 * The microphone binder is left unchanged.
 */
export function bindAudioFile(ui) {
  let pipeline = pipelineForUi(ui);
  let phase = "idle";
  let generation = 0;
  let socket = null;
  let context = null;
  let audio = null;
  let objectUrl = "";
  let mediaMs = 0;
  let paused = false;
  const queue = [];

  function setPhase(next, message) {
    phase = next;
    ui.onPhase(micNotice(next, message));
  }

  function enqueue(buffer) {
    if (paused) return;
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(buffer);
    else {
      queue.push(buffer);
      if (queue.length > 48) queue.shift();
    }
  }

  function onPcm(floatSamples, sampleRate) {
    const down = downsampleBox(floatSamples, sampleRate, 16000);
    const pcm = new Int16Array(down.length);
    let energy = 0;
    for (let i = 0; i < down.length; i += 1) {
      const sample = down[i];
      energy += sample * sample;
      pcm[i] = floatToInt16(sample);
    }
    if (down.length) ui.onLevel(Math.sqrt(energy / down.length));
    if (pcm.length) enqueue(pcm.buffer);
  }

  async function publishSegments(segments) {
    if (!segments?.length) return;
    const end = segments[segments.length - 1].endMs ?? mediaMs;
    mediaMs = Math.max(mediaMs, end);
    ui.onFinal(segments.map((segment) => segment.text).join(" "));
    await pipeline.session.processSegments(segments, mediaMs);
    ui.onSnapshot(pipeline.session.snapshot());
  }

  async function release() {
    if (audio) {
      audio.pause();
      audio.src = "";
    }
    audio = null;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = "";
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "CloseStream" }));
    }
    socket?.close();
    socket = null;
    queue.length = 0;
    if (context) {
      await context.close().catch(() => {});
      context = null;
    }
  }

  async function connect(gen) {
    setPhase("connecting");
    const tokenUrl = await resolveTokenUrl();
    const accessToken = await fetchAccessToken(tokenUrl);
    if (gen !== generation) return;
    const ws = new WebSocket(deepgramBrowserListenUrl(), browserListenProtocols(accessToken));
    ws.binaryType = "arraybuffer";
    socket = ws;
    ws.onopen = () => {
      if (gen !== generation) {
        ws.close();
        return;
      }
      setPhase("live");
      while (queue.length && ws.readyState === WebSocket.OPEN) ws.send(queue.shift());
      void audio?.play();
    };
    ws.onmessage = (event) => {
      if (gen !== generation || typeof event.data !== "string") return;
      const parsed = readDeepgramListenEvent(event.data);
      if (parsed.kind === "partial" && parsed.text) ui.onPartial(parsed.text);
      if (parsed.kind === "final") void publishSegments(parsed.segments);
      if (parsed.kind === "utterance_end") {
        void pipeline.session.flushExtractor(mediaMs).then(() => ui.onSnapshot(pipeline.session.snapshot()));
      }
    };
    ws.onerror = () => {
      if (gen === generation) ws.close();
    };
  }

  async function startFromBlob(blob) {
    if (ACTIVE.has(phase)) await stop();
    pipeline = pipelineForUi(ui);
    mediaMs = 0;
    paused = false;
    const gen = ++generation;
    objectUrl = URL.createObjectURL(blob);
    audio = new Audio(objectUrl);
    audio.preload = "auto";
    context = new AudioContext();
    if (context.state === "suspended") await context.resume();
    const source = context.createMediaElementSource(audio);
    const processor = context.createScriptProcessor(4096, 1, 1);
    const mute = context.createGain();
    mute.gain.value = 0;
    source.connect(context.destination);
    source.connect(processor);
    processor.connect(mute);
    mute.connect(context.destination);
    processor.onaudioprocess = (event) => {
      if (gen !== generation || paused) return;
      onPcm(event.inputBuffer.getChannelData(0), context.sampleRate);
    };
    audio.onended = () => {
      if (gen === generation) void stop();
    };
    try {
      await connect(gen);
    } catch (error) {
      const notice = error?.phase ? micNotice(error.phase) : describeMicFailure(error);
      setPhase(notice.phase, notice.message);
      await release();
    }
  }

  async function startFromUrl(audioUrl) {
    const response = await fetch(audioUrl);
    if (!response.ok) throw new Error("Audio file could not be loaded.");
    const blob = await response.blob();
    await startFromBlob(blob);
    return { ok: true, playing: true };
  }

  async function stop() {
    if (!ACTIVE.has(phase) && phase !== "connecting") return;
    generation += 1;
    await release();
    await pipeline.session.flushExtractor(mediaMs);
    ui.onSnapshot(pipeline.session.snapshot());
    setPhase("stopped");
  }

  ui.button?.addEventListener("click", () => ui.fileInput?.click());
  ui.fileInput?.addEventListener("change", () => {
    const file = ui.fileInput.files?.[0];
    if (!file) return;
    void startFromBlob(file);
    ui.fileInput.value = "";
  });
  ui.pauseButton?.addEventListener("click", () => {
    if (phase === "live") {
      paused = true;
      audio?.pause();
      setPhase("paused");
    } else if (phase === "paused") {
      paused = false;
      void audio?.play();
      setPhase("live");
    }
  });
  ui.stopButton?.addEventListener("click", () => {
    if (ACTIVE.has(phase)) void stop();
  });

  return {
    startFromBlob,
    startFromUrl,
    stop,
    isActive: () => ACTIVE.has(phase),
  };
}
