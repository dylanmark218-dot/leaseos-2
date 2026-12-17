/**
 * Writes the placeholder icons Tauri expects. Solid navy with a small mark.
 * Run once; the PNGs and ICO are committed so a Windows build does not need this.
 */
import { crc32, deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const out = path.resolve("src-tauri/icons");
mkdirSync(out, { recursive: true });

function png(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const navy = [16, 36, 63];
  const mark = [255, 107, 66];
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x++) {
      const i = row + 1 + x * 4;
      const cx = x - size / 2;
      const cy = y - size / 2;
      const inside = Math.abs(cx) < size * 0.28 && Math.abs(cy) < size * 0.28;
      const rgb = inside ? mark : navy;
      raw[i] = rgb[0];
      raw[i + 1] = rgb[1];
      raw[i + 2] = rgb[2];
      raw[i + 3] = 255;
    }
  }
  const chunk = (type, data) => {
    const name = Buffer.from(type);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([name, data])) >>> 0);
    return Buffer.concat([length, name, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function ico(size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const xorSize = size * size * 4;
  const andRow = Math.ceil(size / 32) * 4;
  const andSize = andRow * size;
  const dib = Buffer.alloc(40 + xorSize + andSize);
  dib.writeUInt32LE(40, 0);
  dib.writeInt32LE(size, 4);
  dib.writeInt32LE(size * 2, 8);
  dib.writeUInt16LE(1, 12);
  dib.writeUInt16LE(32, 14);
  dib.writeUInt32LE(xorSize + andSize, 20);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const srcY = size - 1 - y;
      const cx = x - size / 2;
      const cy = srcY - size / 2;
      const inside = Math.abs(cx) < size * 0.28 && Math.abs(cy) < size * 0.28;
      const o = 40 + (y * size + x) * 4;
      dib[o] = inside ? 66 : 63;
      dib[o + 1] = inside ? 107 : 36;
      dib[o + 2] = inside ? 255 : 16;
      dib[o + 3] = 255;
    }
  }
  const entry = Buffer.alloc(16);
  entry[0] = size >= 256 ? 0 : size;
  entry[1] = size >= 256 ? 0 : size;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(dib.length, 8);
  entry.writeUInt32LE(6 + 16, 12);
  return Buffer.concat([header, entry, dib]);
}

writeFileSync(path.join(out, "32x32.png"), png(32));
writeFileSync(path.join(out, "128x128.png"), png(128));
writeFileSync(path.join(out, "128x128@2x.png"), png(256));
writeFileSync(path.join(out, "icon.png"), png(512));
writeFileSync(path.join(out, "icon.ico"), ico(32));
