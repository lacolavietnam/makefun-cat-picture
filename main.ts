// Cutest Cat Picture Showdown entry (Node 22, standard library only).
//
// The picture is the entry.png committed beside this file: a tiny cream
// kitten caught mid-yawn, wedged into a cardboard box that is a little too
// small for it, in warm window light. This program's whole job is to place
// those exact bytes at the output directory's entry.png, after checking
// them against the gate's limits (PNG or JPEG, at most 1 MiB, at most
// 1024 x 1024) and complaining on stderr if the picture is past any of
// them. Nothing is copied unless every check passes, and the copy is read
// back and compared byte-for-byte before the run is allowed to succeed.
//
// Local run:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { closeSync, openSync, readFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';

const MAX_BYTES = 1_048_576; // the gate's size cap: 1 MiB, no more
const MAX_SIDE = 1024; // the gate's dimension cap, per side
const COPY_CHUNK = 64 * 1024; // bytes moved per write while copying

type Format = 'png' | 'jpeg';
interface PictureInfo {
  format: Format;
  width: number;
  height: number;
}

// The committed picture sits beside this file; the harness tells us where
// output goes through MAKEFUN_OUTPUT_DIR and defaults to /output.
const sourceUrl = new URL('./entry.png', import.meta.url);
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const outPath = join(outDir, 'entry.png');

function readAsset(url: URL): Buffer {
  return readFileSync(url);
}

// A picture announces what it is in its first bytes: PNG files start with
// the eight-byte signature 89 50 4E 47 0D 0A 1A 0A, JPEG files with the
// two-byte SOI marker FF D8. Anything else is not a picture the gate takes.
function detectFormat(b: Buffer): Format | null {
  if (b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  return null;
}

// A PNG keeps its dimensions in the IHDR chunk, which opens the file:
// width is the big-endian uint32 at offset 16, height the one at offset 20.
function pngDimensions(b: Buffer): { width: number; height: number } | null {
  if (b.length <= 24) return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

// A JPEG is a walk of segments, each introduced by FF and a marker byte.
// The first start-of-frame segment (markers C0-CF, except C4, C8 and CC,
// which are not frames) carries height at +5 and width at +7 from the FF.
// Standalone markers (01, D0-D8) have no length field and step by 2; the
// walk stops at EOI (D9) or at the scan data (DA), whichever comes first.
function jpegDimensions(b: Buffer): { width: number; height: number } | null {
  let at = 2; // skip the SOI marker itself
  while (at + 9 < b.length && b[at] === 0xff) {
    const marker = b[at + 1]!;
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) return { width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5) };
    if (marker === 0xd9 || marker === 0xda) break;
    at += marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8) ? 2 : 2 + b.readUInt16BE(at + 2);
  }
  return null;
}

function inspectPicture(b: Buffer): PictureInfo | null {
  const format = detectFormat(b);
  if (format === null) return null;
  const size = format === 'png' ? pngDimensions(b) : jpegDimensions(b);
  return size === null ? null : { format, ...size };
}

// Every gate rule appends its own complaint to the shared list, so a bad
// picture reports everything wrong with it in one run, not just the first.
function validate(bytes: Buffer, info: PictureInfo | null, problems: string[]): void {
  if (info === null) {
    problems.push('entry.png: not a PNG or JPEG header I can read');
    return;
  }
  if (bytes.length > MAX_BYTES) {
    problems.push(`entry.png: ${bytes.length} bytes, over the ${MAX_BYTES} cap`);
  }
  if (info.width < 1 || info.height < 1) {
    problems.push(`entry.png: ${info.width}x${info.height} is not a real picture size`);
  }
  if (info.width > MAX_SIDE || info.height > MAX_SIDE) {
    problems.push(`entry.png: ${info.width}x${info.height}, over the ${MAX_SIDE}x${MAX_SIDE} cap`);
  }
}

// Copy in fixed-size chunks rather than one opaque filesystem call, so the
// write is deliberate and the byte count moved is exactly the asset's.
function copyInChunks(bytes: Buffer, destination: string): void {
  const fd = openSync(destination, 'w');
  try {
    for (let at = 0; at < bytes.length; at += COPY_CHUNK) {
      writeSync(fd, bytes, at, Math.min(COPY_CHUNK, bytes.length - at));
    }
  } finally {
    closeSync(fd);
  }
}

// A short or altered write must fail this run loudly instead of quietly
// grading as a different (or broken) entry, so the copy is read back and
// demanded byte-identical to the committed picture.
function verifyCopy(destination: string, expected: Buffer, problems: string[]): void {
  if (!readFileSync(destination).equals(expected)) {
    problems.push('entry.png: the copy differs from the committed picture');
  }
}

const bytes = readAsset(sourceUrl);
const info = inspectPicture(bytes);
const problems: string[] = [];
validate(bytes, info, problems);
if (problems.length === 0) {
  copyInChunks(bytes, outPath);
  verifyCopy(outPath, bytes, problems);
}
for (const problem of problems) console.error(problem);
if (problems.length > 0) process.exit(1);
console.error(`entry.png: copied ${bytes.length} bytes, ${info!.width}x${info!.height}`);
