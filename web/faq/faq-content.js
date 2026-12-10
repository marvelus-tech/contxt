/** Default open row: live research (third item). Hosts may override via mount root `data-default-open`. */
export const DEFAULT_OPEN_ID = "live-research";

const FAQ_DEFINITIONS = [
  {
    id: "what-is-cntxt",
    title: "What is CNTXT?",
    bodyHtml: `<p>CNTXT is a live context companion for spoken content. While you talk, it turns finished sentences into <strong>claims</strong>, groups them into <strong>topics</strong>, and shows <strong>cited facts</strong> instead of a flat transcript wall.</p>
<p>It is built for listeners, journalists, and teams who want verifiable context next to the words, not a search box fed raw speech-to-text.</p>`,
    imgAlt: "Preview of a cited topic card beside a session timeline",
    ctaKey: "record",
    ctaLabel: "Start live session",
  },
  {
    id: "how-it-works",
    title: "How does the pipeline work?",
    bodyHtml: `<p>CNTXT runs four beats in the background:</p>
<ul>
  <li><strong>Transcribe</strong> with local Whisper, batch cloud, or live Deepgram.</li>
  <li><strong>Extract claims</strong> and drop filler that should not drive search.</li>
  <li><strong>Research</strong> checkable statements and keep facts with real source URLs.</li>
  <li><strong>Render topic pages</strong> you can scroll, scrub, and present as a deck.</li>
</ul>`,
    imgAlt: "Diagram-style view of transcribe, claims, citations, and topic pages",
    ctaKey: "demo",
    ctaLabel: "Open the 1992 demo",
  },
  {
    id: "live-research",
    title: "How does live research work?",
    bodyHtml: `<p>Live Record listens in the browser. Finished sentences become claims. Only <strong>checkable</strong> statistics and factual statements open or update a topic slide.</p>
<p>CNTXT searches Wikipedia from your session, scores relevance against the claim, and skips curiosity questions that would mislead keyword search. Facts render as cards with outbound source links.</p>
<p>Homonyms and messy transcripts are treated as discourse, not a raw query string.</p>`,
    imgAlt: "Live research pulling a cited fact card from a spoken claim",
    ctaKey: "live-research-help",
    ctaLabel: "Read how live research works",
  },
  {
    id: "record-and-mic",
    title: "What do I need to record live?",
    bodyHtml: `<p>You need a microphone and a modern browser on the Record page. CNTXT asks for mic permission, streams audio to transcription, and pipes claims through the same research rules as batch sessions.</p>
<p>If live tokens are not configured for your host, Record still explains what to try next and points you to the public demo so you are not stuck on a silent button.</p>`,
    imgAlt: "Record page with a single start control and insight hero",
    ctaKey: "record",
    ctaLabel: "Go to Record",
  },
  {
    id: "saving-sessions",
    title: "How are sessions saved?",
    bodyHtml: `<p>Named sessions on the hub come from baked static packages: audio, topic JSON, and workspace HTML published together.</p>
<p>During live Record you can download a JSON snapshot or save to an account when sign-in is available. Until hosted ingest ships, new cards appear after you publish a bake, not automatically from the browser alone.</p>`,
    imgAlt: "Session hub card with topic count and duration",
    ctaKey: "saving-help",
    ctaLabel: "Read about saving sessions",
  },
  {
    id: "explore-without-mic",
    title: "Can I explore without recording?",
    bodyHtml: `<p>Yes. Open the <strong>1992 debate</strong> demo for a full insight-first workspace: carousel, moments sheet, audio scrub, and Present view.</p>
<p>You can also browse the sample deck or start a named session from the hub when you are ready to speak.</p>`,
    imgAlt: "Demo session workspace with cited facts and timeline",
    ctaKey: "sessions",
    ctaLabel: "Browse sessions",
  },
];

/**
 * @param {{ imgBase?: string; defaultOpenId?: string }} [options]
 * @returns {{ rows: Array<{ id: string; title: string; bodyHtml: string; imgSrc: string; imgAlt: string; ctaKey?: string; ctaLabel?: string }>; defaultOpenId: string }}
 */
export function getFaqContent(options = {}) {
  const imgBase = normalizeBase(options.imgBase ?? "assets/hero/");
  const defaultOpenId = options.defaultOpenId ?? DEFAULT_OPEN_ID;

  const rows = FAQ_DEFINITIONS.map((row) => ({
    id: row.id,
    title: row.title,
    bodyHtml: row.bodyHtml,
    imgSrc: `${imgBase}${row.id}.webp`,
    imgAlt: row.imgAlt,
    ctaKey: row.ctaKey,
    ctaLabel: row.ctaLabel,
  }));

  return { rows, defaultOpenId };
}

/** @param {string} [imgBase] */
export function getFaqRows(imgBase) {
  return getFaqContent({ imgBase }).rows;
}

function normalizeBase(base) {
  if (!base) return "";
  return base.endsWith("/") ? base : `${base}/`;
}