import assert from "node:assert/strict";
import test from "node:test";
import { buildSimplePdf, extractPdfText } from "../pipeline/api/knowledge-pdf.js";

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

test("extractPdfText reports PDFs with no extractable text", async () => {
  const empty = new TextEncoder().encode("%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
  const extracted = await extractPdfText(empty);
  assert.match(extracted.error ?? "", /no extractable text/i);
});

test("extractPdfText rejects non PDF bytes", async () => {
  const extracted = await extractPdfText(new TextEncoder().encode("not a pdf"));
  assert.match(extracted.error ?? "", /not a PDF/i);
});
