/**
 * Saved sessions may have cited pages, a timeline only, or a plain transcript array.
 * Build workspace/present shapes when pages are empty.
 */

function claimTextsFromTimeline(timeline) {
  const out = [];
  const seen = new Set();
  for (const event of timeline ?? []) {
    const text = String(event?.claim ?? event?.detail ?? "").trim();
    const id = String(event?.refId ?? event?.id ?? `${event?.mediaMs ?? ""}:${text}`);
    if (!text || seen.has(id)) continue;
    seen.add(id);
    out.push({ text, mediaMs: Number(event?.mediaMs ?? 0) });
  }
  return out;
}

/** @param {{ pages?: unknown[]; timeline?: unknown[]; transcript?: string[] }} snapshot */
export function normalizeSavedSnapshot(snapshot) {
  const pages = Array.isArray(snapshot?.pages) ? snapshot.pages : [];
  const timeline = Array.isArray(snapshot?.timeline) ? snapshot.timeline : [];
  const transcript = Array.isArray(snapshot?.transcript)
    ? snapshot.transcript.map((line) => String(line).trim()).filter(Boolean)
    : [];

  if (pages.length > 0) {
    return { pages, timeline, transcript, transcriptOnly: false, lineCount: transcript.length };
  }

  const fromTimeline = claimTextsFromTimeline(timeline);
  const lines =
    transcript.length > 0
      ? transcript.map((text, index) => ({
          text,
          mediaMs: fromTimeline[index]?.mediaMs ?? index * 1000,
        }))
      : fromTimeline;

  const syntheticPages = lines.map((row, index) => {
    const text = row.text;
    const title = text.length > 56 ? `${text.slice(0, 55).trimEnd()}…` : text;
    return {
      id: `transcript-${index + 1}`,
      title,
      currentClaim: text,
      facts: [],
      createdAtMs: row.mediaMs,
    };
  });

  return {
    pages: syntheticPages,
    timeline,
    transcript: lines.map((row) => row.text),
    transcriptOnly: syntheticPages.length > 0,
    lineCount: lines.length,
  };
}