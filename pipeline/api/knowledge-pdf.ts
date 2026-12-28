/** Extract text from text-based PDFs without a third-party service. */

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

function blobFromBytes(bytes: Uint8Array): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy]);
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array | null> {
  try {
    const stream = blobFromBytes(bytes).stream().pipeThrough(new DecompressionStream("deflate"));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    try {
      const stream = blobFromBytes(bytes).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      const buf = await new Response(stream).arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      return null;
    }
  }
}

function unescapePdfString(raw: string): string {
  return raw
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\b/g, "\b")
    .replace(/\\f/g, "\f")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\")
    .replace(/\\(\d{1,3})/g, (_, oct) => String.fromCharCode(Number.parseInt(oct, 8)));
}

function decodeHex(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  let out = "";
  for (let i = 0; i + 1 < clean.length; i += 2) {
    out += String.fromCharCode(Number.parseInt(clean.slice(i, i + 2), 16));
  }
  return out;
}

export function extractTextOperators(content: string): string {
  const parts: string[] = [];
  const tj = /\((?:\\.|[^\\)])*\)\s*Tj/g;
  let match: RegExpExecArray | null;
  while ((match = tj.exec(content))) {
    const inner = match[0].replace(/\)\s*Tj$/, "").slice(1);
    parts.push(unescapePdfString(inner));
  }
  const hexTj = /<([0-9A-Fa-f\s]+)>\s*Tj/g;
  while ((match = hexTj.exec(content))) {
    parts.push(decodeHex(match[1] ?? ""));
  }
  const arrays = /\[(.*?)\]\s*TJ/gs;
  while ((match = arrays.exec(content))) {
    const body = match[1] ?? "";
    const strs = body.match(/\((?:\\.|[^\\)])*\)/g) ?? [];
    for (const s of strs) parts.push(unescapePdfString(s.slice(1, -1)));
    const hexes = body.match(/<([0-9A-Fa-f\s]+)>/g) ?? [];
    for (const h of hexes) parts.push(decodeHex(h.slice(1, -1)));
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

interface PdfObject {
  id: number;
  body: string;
  stream?: Uint8Array;
}

function parseObjects(source: string, bytes: Uint8Array): PdfObject[] {
  const objects: PdfObject[] = [];
  const re = /(\d+)\s+0\s+obj([\s\S]*?)endobj/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const id = Number(match[1]);
    const body = match[2] ?? "";
    const streamMatch = body.match(/stream\r?\n([\s\S]*?)endstream/);
    let stream: Uint8Array | undefined;
    if (streamMatch) {
      const start = (match.index ?? 0) + match[0].indexOf("stream");
      const after = source.slice(start).match(/^stream\r?\n/);
      const dataStart = start + (after?.[0].length ?? 7);
      const end = source.indexOf("endstream", dataStart);
      if (end > dataStart) {
        stream = bytes.subarray(dataStart, end);
        if (stream.length && stream[stream.length - 1] === 0x0a) {
          stream = stream.subarray(0, stream[stream.length - 2] === 0x0d ? stream.length - 2 : stream.length - 1);
        }
      }
    }
    objects.push({ id, body, stream });
  }
  return objects;
}

function refsIn(body: string, key: string): number[] {
  const block = body.match(new RegExp(`/${key}\\s*(\\[[^\\]]+\\]|\\d+\\s+0\\s+R)`));
  if (!block?.[1]) return [];
  return [...block[1].matchAll(/(\d+)\s+0\s+R/g)].map((m) => Number(m[1]));
}

async function decodeStream(obj: PdfObject): Promise<string> {
  if (!obj.stream) return "";
  const flate = /\/Filter\s*\/FlateDecode/.test(obj.body) || /\/Filter\s*\[\s*\/FlateDecode/.test(obj.body);
  let data = obj.stream;
  if (flate) {
    const inflated = await inflate(data);
    if (!inflated) return "";
    data = inflated;
  }
  return latin1(data);
}

function pageObjectIds(objects: PdfObject[]): number[] {
  const byId = new Map(objects.map((o) => [o.id, o]));
  const pages: number[] = [];
  const walk = (id: number, seen: Set<number>) => {
    if (seen.has(id)) return;
    seen.add(id);
    const obj = byId.get(id);
    if (!obj) return;
    if (/\/Type\s*\/Pages\b/.test(obj.body)) {
      for (const kid of refsIn(obj.body, "Kids")) walk(kid, seen);
      return;
    }
    if (/\/Type\s*\/Page\b/.test(obj.body)) pages.push(id);
  };
  const catalog = objects.find((o) => /\/Type\s*\/Catalog\b/.test(o.body));
  if (catalog) {
    const pagesRef = refsIn(catalog.body, "Pages")[0];
    if (pagesRef) walk(pagesRef, new Set());
  }
  if (!pages.length) {
    for (const obj of objects) {
      if (/\/Type\s*\/Page\b/.test(obj.body) && !/\/Type\s*\/Pages\b/.test(obj.body)) {
        pages.push(obj.id);
      }
    }
  }
  return pages;
}

export async function extractPdfText(bytes: Uint8Array): Promise<PdfExtractResult> {
  if (bytes.length < 5 || latin1(bytes.subarray(0, 5)) !== "%PDF-") {
    return { pages: [], pageCount: 0, error: "This file is not a PDF." };
  }
  const source = latin1(bytes);
  const objects = parseObjects(source, bytes);
  const byId = new Map(objects.map((o) => [o.id, o]));
  const pageIds = pageObjectIds(objects);
  const pages: PdfPageText[] = [];
  let pageNumber = 0;
  for (const id of pageIds) {
    pageNumber += 1;
    const page = byId.get(id);
    if (!page) continue;
    const contentIds = refsIn(page.body, "Contents");
    const texts: string[] = [];
    for (const cid of contentIds) {
      const content = byId.get(cid);
      if (!content) continue;
      const decoded = await decodeStream(content);
      const extracted = extractTextOperators(decoded);
      if (extracted) texts.push(extracted);
    }
    const text = texts.join(" ").replace(/\s+/g, " ").trim();
    if (text) pages.push({ pageNumber, text });
  }
  if (!pages.length) {
    // Fallback: scan every decoded stream when page maps are incomplete.
    const loose: string[] = [];
    for (const obj of objects) {
      if (!obj.stream) continue;
      const decoded = await decodeStream(obj);
      const extracted = extractTextOperators(decoded);
      if (extracted) loose.push(extracted);
    }
    if (loose.length) {
      return {
        pages: loose.map((text, i) => ({ pageNumber: i + 1, text })),
        pageCount: loose.length,
      };
    }
    return {
      pages: [],
      pageCount: pageIds.length,
      error: "This PDF has no extractable text. Scanned image PDFs are not supported yet.",
    };
  }
  return { pages, pageCount: pageIds.length || pages.length };
}

/** Build a tiny uncompressed PDF for tests. */
export function buildSimplePdf(pages: string[]): Uint8Array {
  const objs: string[] = [];
  objs.push("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n");
  const kids = pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ");
  objs.push(`2 0 obj << /Type /Pages /Kids [${kids}] /Count ${pages.length} >> endobj\n`);
  pages.forEach((text, i) => {
    const pageId = 3 + i * 2;
    const contentId = pageId + 1;
    const escaped = text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
    const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
    objs.push(
      `${pageId} 0 obj << /Type /Page /Parent 2 0 R /Contents ${contentId} 0 R /MediaBox [0 0 612 792] >> endobj\n`,
    );
    objs.push(
      `${contentId} 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream\nendobj\n`,
    );
  });
  const body = `%PDF-1.4\n${objs.join("")}trailer << /Root 1 0 R >>\n%%EOF\n`;
  return new TextEncoder().encode(body);
}
