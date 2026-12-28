/** Extract PDF page text in the browser with self-hosted pdf.js. */

function joinTextItems(items) {
  let out = "";
  for (const item of items) {
    const piece = String(item.str ?? "");
    if (!piece) {
      if (item.hasEOL) out += "\n";
      continue;
    }
    if (out && !/\s$/.test(out) && !/^[\s.,;:!?)]/.test(piece)) out += " ";
    out += piece;
    if (item.hasEOL) out += "\n";
  }
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
}

function isReadablePdfText(text) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length < 24) return false;
  const letters = (clean.match(/[A-Za-z]/g) ?? []).length;
  const words = clean.split(/\s+/).filter((word) => /[A-Za-z]{3,}/.test(word));
  if (letters < 20 || words.length < 4) return false;
  const weird = (clean.match(/[\u0000-\u0008\uFFFD\uE000-\uF8FF]/g) ?? []).length;
  if (weird / clean.length > 0.04) return false;
  const replacement = (clean.match(/[^\x09\x0a\x0d\x20-\x7e]/g) ?? []).length;
  if (replacement / clean.length > 0.35 && words.length < 8) return false;
  const avgWord = words.reduce((sum, word) => sum + word.length, 0) / words.length;
  if (avgWord < 2.4) return false;
  return true;
}

export async function extractPdfPagesInBrowser(file) {
  const pdfjs = await import("./vendor/pdfjs/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
  const data = new Uint8Array(await file.arrayBuffer());
  const loading = pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: true });
  const doc = await loading.promise;
  const pages = [];
  const pageCount = doc.numPages;
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    const text = joinTextItems(content.items);
    if (isReadablePdfText(text)) pages.push({ pageNumber, text });
  }
  await doc.destroy();
  return { pageCount, pages };
}
