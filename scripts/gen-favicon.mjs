#!/usr/bin/env node
/**
 * Writes web/favicon.ico (16px and 32px) from a simple CNTXT monogram bitmap.
 */
import { writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(resolve(dirname(fileURLToPath(import.meta.url)), ".."), "web/favicon.ico");

/** @param {number} size */
function raster(size) {
  const px = new Uint8Array(size * size * 4);
  const ink = [0x17, 0x19, 0x1a, 0xff];
  const paper = [0xf0, 0xf3, 0xf4, 0xff];
  const rOuter = size * 0.5 - 0.5;
  const rCorner = size * 0.22;
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const dx = Math.abs(x - cx);
      const dy = Math.abs(y - cy);
      const inRounded =
        dx <= cx - rCorner + 0.5 ||
        dy <= cy - rCorner + 0.5 ||
        (dx - (cx - rCorner)) ** 2 + (dy - (cy - rCorner)) ** 2 <= rCorner ** 2;
      if (!inRounded) {
        px.set(paper, i);
        continue;
      }
      const ang = Math.atan2(y - cy, x - cx);
      const dist = Math.hypot(x - cx, y - cy);
      const gap = 0.72;
      const onC =
        dist >= rOuter * 0.38 &&
        dist <= rOuter * 0.92 &&
        (ang > gap || ang < -gap);
      const stroke = onC && dist <= rOuter * 0.88 && dist >= rOuter * 0.48;
      const color = stroke ? paper : ink;
      px.set(color, i);
    }
  }
  return px;
}

/** @param {number} size */
function bmp(size, pixels) {
  const header = 40;
  const rowBytes = size * 4;
  const pixelBytes = rowBytes * size;
  const buf = Buffer.alloc(header + pixelBytes);
  let o = 0;
  buf.writeUInt32LE(header, o);
  o += 4;
  buf.writeInt32LE(size, o);
  o += 4;
  buf.writeInt32LE(size * 2, o);
  o += 4;
  buf.writeUInt16LE(1, o);
  o += 2;
  buf.writeUInt16LE(32, o);
  o += 2;
  buf.writeUInt32LE(0, o);
  o += 4;
  buf.writeUInt32LE(pixelBytes, o);
  o += 20;
  for (let y = size - 1; y >= 0; y--) {
    for (let x = 0; x < size; x++) {
      const src = (y * size + x) * 4;
      buf[o++] = pixels[src];
      buf[o++] = pixels[src + 1];
      buf[o++] = pixels[src + 2];
      buf[o++] = pixels[src + 3];
    }
  }
  return buf;
}

function ico(images) {
  const count = images.length;
  const header = 6 + count * 16;
  let offset = header;
  const parts = images.map(({ size, bmp: b }) => {
    const entry = { size, bmp: b, offset };
    offset += b.length;
    return entry;
  });
  const buf = Buffer.alloc(offset);
  let o = 0;
  buf.writeUInt16LE(0, o);
  o += 2;
  buf.writeUInt16LE(1, o);
  o += 2;
  buf.writeUInt16LE(count, o);
  o += 2;
  for (const { size, bmp: b, offset: off } of parts) {
    buf[o++] = size === 256 ? 0 : size;
    buf[o++] = size === 256 ? 0 : size;
    buf[o++] = 0;
    buf[o++] = 0;
    buf.writeUInt16LE(1, o);
    o += 2;
    buf.writeUInt16LE(32, o);
    o += 2;
    buf.writeUInt32LE(b.length, o);
    o += 4;
    buf.writeUInt32LE(off, o);
    o += 4;
  }
  for (const { bmp: b } of parts) {
    b.copy(buf, o);
    o += b.length;
  }
  return buf;
}

const sizes = [16, 32];
const images = sizes.map((size) => {
  const pixels = raster(size);
  return { size, bmp: bmp(size, pixels) };
});

await writeFile(out, ico(images));
console.log(`wrote ${out}`);