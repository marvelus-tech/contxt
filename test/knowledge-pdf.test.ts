import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import test from "node:test";
import { buildSimplePdf, extractPdfText, isReadablePdfText } from "../pipeline/api/knowledge-pdf.js";

function ascii85Encode(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 4) {
    const chunk = bytes.subarray(i, Math.min(i + 4, bytes.length));
    let value = 0;
    for (let j = 0; j < 4; j += 1) value = value * 256 + (chunk[j] ?? 0);
    const chars = ["", "", "", "", ""];
    for (let j = 4; j >= 0; j -= 1) {
      chars[j] = String.fromCharCode((value % 85) + 33);
      value = Math.floor(value / 85);
    }
    out += chars.slice(0, chunk.length + 1).join("");
  }
  return `${out}~>`;
}

function pdfWithStream(stream: string, extra = ""): Uint8Array {
  const objs = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    `3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> >> endobj\n`,
    `4 0 obj << /Length ${stream.length}${extra} >> stream\n${stream}\nendstream\nendobj\n`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
  ];
  return new TextEncoder().encode(`%PDF-1.4\n${objs.join("")}trailer << /Root 1 0 R >>\n%%EOF\n`);
}

function reportLabAscii85Pdf(text: string): Uint8Array {
  const content = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const compressed = deflateSync(Buffer.from(content, "latin1"));
  const encoded = ascii85Encode(compressed);
  return pdfWithStream(encoded, " /Filter [/ASCII85Decode /FlateDecode]");
}

function latexKerningPdf(): Uint8Array {
  const stream = "BT /F1 12 Tf 72 720 Td [(T) -18 (ransformer models use attention for sequence transduction.)] TJ ET";
  return pdfWithStream(stream);
}

function identityPdf(withUnicode: boolean): Uint8Array {
  const sentence = "Note the civic solar canopy commissioning notes.";
  const codes = new Map<string, number>();
  let next = 1;
  let hex = "";
  for (const char of sentence) {
    if (!codes.has(char)) {
      codes.set(char, next);
      next += 1;
    }
    hex += codes.get(char)!.toString(16).padStart(4, "0");
  }
  const bf = [...codes.entries()]
    .map(([char, code]) => `<${code.toString(16).padStart(4, "0")}> <${char.charCodeAt(0).toString(16).padStart(4, "0")}>`)
    .join("\n");
  const cmap = `begincmap
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
${codes.size} beginbfchar
${bf}
endbfchar
endcmap`;
  const content = `BT /F1 12 Tf 72 720 Td <${hex}> Tj ET`;
  const objs = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
    `4 0 obj << /Length ${content.length} >> stream\n${content}\nendstream\nendobj\n`,
    `5 0 obj << /Type /Font /Subtype /Type0 /BaseFont /Custom /Encoding /Identity-H /DescendantFonts [7 0 R]${withUnicode ? " /ToUnicode 6 0 R" : ""} >> endobj\n`,
    "7 0 obj << /Type /Font /Subtype /CIDFontType2 /BaseFont /Custom /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 8 0 R /DW 600 /CIDToGIDMap /Identity >> endobj\n",
    "8 0 obj << /Type /FontDescriptor /FontName /Custom /Flags 4 /FontBBox [0 0 600 700] /ItalicAngle 0 /Ascent 700 /Descent -200 /CapHeight 700 /StemV 80 >> endobj\n",
  ];
  if (withUnicode) objs.push(`6 0 obj << /Length ${cmap.length} >> stream\n${cmap}\nendstream\nendobj\n`);
  return new TextEncoder().encode(`%PDF-1.4\n${objs.join("")}trailer << /Root 1 0 R >>\n%%EOF\n`);
}

function unreadableGlyphPdf(): Uint8Array {
  const glyphs = Array.from({ length: 40 }, (_, i) => String.fromCharCode(0xe000 + (i % 20))).join("");
  const stream = `BT /F1 12 Tf 72 720 Td (${glyphs}) Tj ET`;
  return pdfWithStream(stream);
}

test("extractPdfText reads page text and page numbers", async () => {
  const pdf = buildSimplePdf([
    "Northwind Studio installs civic solar canopies.",
    "Commissioning reports list measured output for each canopy.",
  ]);
  const extracted = await extractPdfText(pdf);
  assert.equal(extracted.error, undefined);
  assert.equal(extracted.pages.length, 2);
  assert.equal(extracted.pages[0]?.pageNumber, 1);
  assert.match(extracted.pages[0]?.text ?? "", /solar canopies/);
  assert.match(extracted.pages[1]?.text ?? "", /Commissioning reports/);
});

test("extractPdfText reads ReportLab ASCII85 plus Flate streams", async () => {
  const extracted = await extractPdfText(
    reportLabAscii85Pdf("Northwind commissioning notes for civic solar canopies."),
  );
  assert.equal(extracted.error, undefined);
  assert.match(extracted.pages[0]?.text ?? "", /civic solar canopies/);
});

test("extractPdfText keeps LaTeX kerning from splitting Transformer", async () => {
  const extracted = await extractPdfText(latexKerningPdf());
  assert.equal(extracted.error, undefined);
  assert.match(extracted.pages[0]?.text ?? "", /Transformer models/);
  assert.doesNotMatch(extracted.pages[0]?.text ?? "", /T ransformer/);
});

test("extractPdfText uses a ToUnicode map", async () => {
  const extracted = await extractPdfText(identityPdf(true));
  assert.equal(extracted.error, undefined);
  assert.match(extracted.pages[0]?.text ?? "", /civic solar canopy/);
});

test("Identity-H text without ToUnicode is not marked readable", async () => {
  const extracted = await extractPdfText(identityPdf(false));
  assert.match(extracted.error ?? "", /no readable text/i);
  assert.equal(extracted.pages.length, 0);
});

test("unreadable glyph text is rejected", async () => {
  assert.equal(isReadablePdfText("\uE000\uE001\uE002\uE003 glyph soup"), false);
  const extracted = await extractPdfText(unreadableGlyphPdf());
  assert.match(extracted.error ?? "", /no readable text/i);
  assert.equal(extracted.pages.length, 0);
});

test("extractPdfText reports PDFs with no extractable text", async () => {
  const empty = new TextEncoder().encode("%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
  const extracted = await extractPdfText(empty);
  assert.match(extracted.error ?? "", /no readable text|could not be read/i);
});

test("extractPdfText rejects non PDF bytes", async () => {
  const extracted = await extractPdfText(new TextEncoder().encode("not a pdf"));
  assert.match(extracted.error ?? "", /not a PDF/i);
});
