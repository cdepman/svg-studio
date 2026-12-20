// Illustrator .ai files are PDFs that also carry Illustrator's own copy of the
// artwork ("private data"). The PDF half is flattened: no layers, no groups,
// and a radial repeat is just hundreds of stamped-out shapes. The private half
// has the real structure, so that is what we read.
//
// The private data is split across numbered PDF stream objects named in one
// dictionary (/AIPrivateData1 12 0 R /AIPrivateData2 13 0 R ...). Joined in
// order they form one buffer: a short marker, then a Zstandard-compressed
// PostScript-like text (see importAi.ts for that text).

import { decompress } from "fzstd";

const ZSTD_MARK = "%AI24_ZStandard_Data";

function ascii(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function find(hay: Uint8Array, needle: Uint8Array, from = 0, to = hay.length): number {
  const first = needle[0];
  const last = to - needle.length;
  let i = hay.indexOf(first, from);
  while (i !== -1 && i <= last) {
    let k = 1;
    while (k < needle.length && hay[i + k] === needle[k]) k++;
    if (k === needle.length) return i;
    i = hay.indexOf(first, i + 1);
  }
  return -1;
}

function latin1(bytes: Uint8Array, from: number, to: number): string {
  let s = "";
  for (let i = from; i < to; i += 8192) s += String.fromCharCode(...bytes.subarray(i, Math.min(to, i + 8192)));
  return s;
}

const isDigit = (b: number) => b >= 48 && b <= 57;

/** Byte offset of every "N 0 obj" in the file. A later definition wins, as in PDF. */
function objectOffsets(bytes: Uint8Array): Map<number, number> {
  const out = new Map<number, number>();
  const pat = ascii(" 0 obj");
  let i = find(bytes, pat);
  while (i !== -1) {
    let s = i;
    while (s > 0 && isDigit(bytes[s - 1])) s--;
    if (s < i && (s === 0 || !isDigit(bytes[s - 1])) && i - s <= 9) out.set(Number(latin1(bytes, s, i)), i + pat.length);
    i = find(bytes, pat, i + pat.length);
  }
  return out;
}

export function looksLikeAi(bytes: Uint8Array): boolean {
  return bytes.length > 8 && latin1(bytes, 0, 5) === "%PDF-" && find(bytes, ascii("/AIPrivateData1 ")) !== -1;
}

/**
 * The decompressed private data of an .ai file, or null when the file has none
 * we can read (saved without "Create PDF Compatible File" off is fine; saved
 * by a very old Illustrator, or cut short, is not).
 */
export function aiPrivateData(bytes: Uint8Array): Uint8Array | null {
  const at = find(bytes, ascii("/AIPrivateData1 "));
  if (at === -1) return null;
  // The dictionary that lists the parts: from the "<<" before to the ">>" after.
  let open = at;
  while (open > 0 && !(bytes[open] === 60 && bytes[open + 1] === 60)) open--;
  const close = find(bytes, ascii(">>"), at);
  if (close === -1) return null;
  const dict = latin1(bytes, open, close);
  const refs: [number, number][] = [];
  for (const m of dict.matchAll(/\/AIPrivateData(\d+) (\d+) 0 R/g)) refs.push([Number(m[1]), Number(m[2])]);
  refs.sort((a, b) => a[0] - b[0]);

  const offsets = objectOffsets(bytes);
  const streamTok = ascii("stream");
  const parts: Uint8Array[] = [];
  let total = 0;
  for (const [, obj] of refs) {
    const off = offsets.get(obj);
    if (off === undefined) return null;
    const st = find(bytes, streamTok, off, Math.min(bytes.length, off + 400));
    if (st === -1) return null;
    const len = /\/Length (\d+)(?! \d+ R)/.exec(latin1(bytes, off, st));
    let start = st + streamTok.length;
    if (bytes[start] === 13) start++;
    if (bytes[start] === 10) start++;
    let end: number;
    if (len) end = start + Number(len[1]);
    else {
      end = find(bytes, ascii("endstream"), start);
      if (end === -1) return null;
    }
    if (end > bytes.length) return null; // file cut short
    parts.push(bytes.subarray(start, end));
    total += end - start;
  }
  const joined = new Uint8Array(total);
  let p = 0;
  for (const part of parts) {
    joined.set(part, p);
    p += part.length;
  }

  const mark = find(joined, ascii(ZSTD_MARK), 0, Math.min(joined.length, 4096));
  if (mark !== -1) {
    try {
      return decompress(joined.subarray(mark + ZSTD_MARK.length));
    } catch {
      return null;
    }
  }
  // Uncompressed private data starts straight in with the PostScript header.
  if (latin1(joined, 0, 4) === "%!PS") return joined;
  return null;
}
