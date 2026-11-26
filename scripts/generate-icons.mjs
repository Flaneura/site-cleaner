import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const iconsDir = path.resolve(__dirname, '../extension/icons');

function makeCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
}

const CRC_TABLE = makeCrcTable();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  const outDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inDist = Math.min(Math.max(qx, qy), 0);
  return outDist + inDist - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp01((pax * bax + pay * bay) / (bax * bax + bay * bay));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function renderIcon(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const aa = 1.1 / size;

  for (let y = 0; y < size; y += 1) {
    const rowOffset = y * (size * 4 + 1);
    raw[rowOffset] = 0; // filter: None
    const ny = (y + 0.5) / size;

    for (let x = 0; x < size; x += 1) {
      const nx = (x + 0.5) / size;
      const idx = rowOffset + 1 + x * 4;

      // Rounded squircle background
      const bgDist = sdRoundedBox(nx, ny, 0.5, 0.5, 0.43, 0.43, 0.20);
      const bgAlpha = 1 - smoothstep(-aa, aa, bgDist);

      if (bgAlpha <= 0.001) {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
        continue;
      }

      // Subtle top-left to bottom-right teal-slate gradient
      const grad = clamp01((nx * 0.45 + ny * 0.55));
      let r = Math.round(15 + (13 - 15) * grad);
      let g = Math.round(138 + (98 - 138) * grad);
      let b = Math.round(125 + (110 - 125) * grad);

      // Crisp shield/ring + sparkle sweep glyph in white
      const ringRadius = 0.235;
      const ringStroke = Math.max(0.042, 1.35 / size);
      const distCenter = Math.hypot(nx - 0.48, ny - 0.52);
      const angle = Math.atan2(ny - 0.52, nx - 0.48);
      // Leave an opening in top-right quadrant for the sparkle
      const inGap = angle > -1.05 && angle < -0.15;
      const ringDist = inGap ? 1 : Math.abs(distCenter - ringRadius) - ringStroke;

      // Checkmark / clean sweep inside
      const seg1 = sdSegment(nx, ny, 0.37, 0.53, 0.46, 0.62) - ringStroke * 0.95;
      const seg2 = sdSegment(nx, ny, 0.46, 0.62, 0.66, 0.39) - ringStroke * 0.95;

      // Small sparkle cross in top-right
      const spX = 0.69;
      const spY = 0.29;
      const sp1 = sdSegment(nx, ny, spX - 0.06, spY, spX + 0.06, spY) - ringStroke * 0.62;
      const sp2 = sdSegment(nx, ny, spX, spY - 0.06, spX, spY + 0.06) - ringStroke * 0.62;

      const glyphDist = Math.min(ringDist, seg1, seg2, sp1, sp2);
      const glyphAlpha = 1 - smoothstep(-aa, aa, glyphDist);

      r = Math.round(r * (1 - glyphAlpha) + 255 * glyphAlpha);
      g = Math.round(g * (1 - glyphAlpha) + 255 * glyphAlpha);
      b = Math.round(b * (1 - glyphAlpha) + 255 * glyphAlpha);

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = Math.round(bgAlpha * 255);
    }
  }

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

fs.mkdirSync(iconsDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const outPath = path.join(iconsDir, `icon${size}.png`);
  fs.writeFileSync(outPath, renderIcon(size));
}
console.log('Generated extension icons: 16, 32, 48, 128');
