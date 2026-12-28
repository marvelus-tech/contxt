/** Extract text from PDFs with pdf.js, including ToUnicode maps and common filters. */

import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { WorkerMessageHandler } from "pdfjs-dist/legacy/build/pdf.worker.mjs";

// Workers resolve pdf.js as Node, then the fake worker dynamic-imports ./pdf.worker.mjs
// from file:///bundle/, which is not packaged. Provide the handler before getDocument.
const pdfjsGlobal = globalThis as typeof globalThis & {
  pdfjsWorker?: { WorkerMessageHandler: unknown };
};
pdfjsGlobal.pdfjsWorker = { WorkerMessageHandler };

export interface PdfPageText {
  pageNumber: number;
  text: string;
}

export interface PdfExtractResult {
  pages: PdfPageText[];
  pageCount: number;
  error?: string;
}

function latin1(bytes: Uint8Array): string {
  let out = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return out;
}

export function isReadablePdfText(text: string): boolean {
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

function joinTextItems(items: { str?: string; hasEOL?: boolean }[]): string {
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

const MAX_CLIENT_PDF_PAGES = 80;
const MAX_CLIENT_PAGE_CHARS = 20_000;

/** Re-check page text extracted in the browser before storing it. */
export function validateClientPdfPages(raw: unknown): PdfExtractResult {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_CLIENT_PDF_PAGES) {
    return { pages: [], pageCount: 0, error: "This PDF could not be read." };
  }
  const pages: PdfPageText[] = [];
  let pageCount = 0;
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as { pageNumber?: unknown; text?: unknown };
    const pageNumber = Number(row.pageNumber);
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > MAX_CLIENT_PDF_PAGES) continue;
    pageCount = Math.max(pageCount, pageNumber);
    const text = String(row.text ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_CLIENT_PAGE_CHARS);
    if (isReadablePdfText(text)) pages.push({ pageNumber, text });
  }
  if (!pages.length) {
    return {
      pages: [],
      pageCount,
      error: "This PDF has no readable text. Scanned images and unreadable glyph encodings are not imported.",
    };
  }
  return { pages, pageCount };
}

export async function extractPdfText(bytes: Uint8Array): Promise<PdfExtractResult> {
  if (bytes.length < 5 || latin1(bytes.subarray(0, 5)) !== "%PDF-") {
    return { pages: [], pageCount: 0, error: "This file is not a PDF." };
  }
  try {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const loading = getDocument({
      data: copy,
      isEvalSupported: false,
      useSystemFonts: true,
      verbosity: 0,
      useWorkerFetch: false,
    });
    const doc = await loading.promise;
    const pages: PdfPageText[] = [];
    const pageCount = doc.numPages;
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = joinTextItems(content.items as { str?: string; hasEOL?: boolean }[]);
      if (isReadablePdfText(text)) pages.push({ pageNumber, text });
    }
    await doc.destroy();
    if (!pages.length) {
      return {
        pages: [],
        pageCount,
        error: "This PDF has no readable text. Scanned images and unreadable glyph encodings are not imported.",
      };
    }
    return { pages, pageCount };
  } catch {
    return {
      pages: [],
      pageCount: 0,
      error: "This PDF could not be read.",
    };
  }
}

/** Build a tiny uncompressed PDF for tests. */
export function buildSimplePdf(pages: string[]): Uint8Array {
  const objs: string[] = [];
  objs.push("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n");
  const kids = pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ");
  objs.push(`2 0 obj << /Type /Pages /Kids [${kids}] /Count ${pages.length} >> endobj\n`);
  const fontId = 3 + pages.length * 2;
  pages.forEach((text, i) => {
    const pageId = 3 + i * 2;
    const contentId = pageId + 1;
    const escaped = text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
    const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
    objs.push(
      `${pageId} 0 obj << /Type /Page /Parent 2 0 R /Contents ${contentId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> >> endobj\n`,
    );
    objs.push(
      `${contentId} 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream\nendobj\n`,
    );
  });
  objs.push(`${fontId} 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n`);
  const body = `%PDF-1.4\n${objs.join("")}trailer << /Root 1 0 R >>\n%%EOF\n`;
  return new TextEncoder().encode(body);
}
