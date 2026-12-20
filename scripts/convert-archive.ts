// Batch-convert Illustrator (.ai) files to SVGs that Radial Repeat Studio opens as real designs.
//
//   brew install poppler librsvg imagemagick
//   npm run convert:archive -- ~/Art/illustrator ~/Art/svg [--force]
//
// Each file is read two ways:
//   1. Natively, from Illustrator's own data inside the file: real layers and groups, with
//      radial, mirror and grid repeats kept live. Saved as a studio SVG (drawing + editable design).
//   2. Through its PDF half with pdftocairo: an exact picture, but one flat list of shapes.
// The two are drawn and compared. When the native reading matches the picture it is kept;
// otherwise (placed photos, text, Illustrator-only effects) the flat picture is kept instead.
// Every artboard becomes its own SVG. Up-to-date outputs are skipped, so reruns are cheap.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { thinFile } from "./thin-svg.mjs";
import { importAiFile, type AiImportResult } from "../src/io/importAi";
import { exportSvg } from "../src/io/exportSvg";
import { embedDoc } from "../src/io/studioFormat";
import type { Doc, SceneNode } from "../src/model/types";

/** How far the native drawing may differ from the PDF picture (RMS error, 0 to 1) and still be kept. */
const CLOSE_ENOUGH = 0.02;

const args = process.argv.slice(2);
const force = args.includes("--force");
const [input, output = "converted-svg"] = args.filter((a) => !a.startsWith("--"));
if (!input) {
  console.error("Usage: npm run convert:archive -- <folder with .ai files> [output folder] [--force]");
  process.exit(1);
}
const has = (bin: string, flag = "--version") => !spawnSync(bin, [flag]).error;
if (!has("pdftocairo", "-v")) {
  console.error("pdftocairo not found. Install it with: brew install poppler");
  process.exit(1);
}
const canCompare = has("rsvg-convert") && has("magick");
if (!canCompare) console.warn("rsvg-convert or magick not found (brew install librsvg imagemagick): files with anything the studio can't read will stay flat, unchecked.");

const inRoot = resolve(input);
const outRoot = resolve(output);
const tmp = mkdtempSync(join(tmpdir(), "rrs-convert-"));
const files: string[] = [];
(function walk(dir: string) {
  for (const name of readdirSync(dir)) {
    if (name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (/\.(ai|pdf)$/i.test(name)) files.push(p);
  }
})(inRoot);

/** RMS difference between two SVGs drawn at 512px on white, or null if either won't draw. */
function difference(a: string, b: string): number | null {
  const png = (svg: string, out: string) => spawnSync("rsvg-convert", ["-u", "-w", "512", "-b", "white", svg, "-o", out]).status === 0 && existsSync(out);
  const pa = join(tmp, "a.png");
  const pb = join(tmp, "b.png");
  rmSync(pa, { force: true });
  rmSync(pb, { force: true });
  if (!png(a, pa) || !png(b, pb)) return null;
  const r = spawnSync("magick", ["compare", "-metric", "RMSE", pa, pb, "null:"], { encoding: "utf8" });
  const m = /\(([\d.eE+-]+)\)/.exec(`${r.stderr}${r.stdout}`);
  return m ? Number(m[1]) : null;
}

function flatPage(file: string, page: number, out: string): string | null {
  const r = spawnSync("pdftocairo", ["-svg", "-f", String(page), "-l", String(page), file, out], { encoding: "utf8" });
  if (r.status === 0 && existsSync(out)) return null;
  return (r.stderr || "no PDF data (saved without 'Create PDF Compatible File'?)").trim().split("\n")[0];
}

/** Live repeats (radial, mirror, grid) among these nodes. */
function liveRepeats(nodes: SceneNode[]): number {
  let n = 0;
  for (const node of nodes) n += (node.modifiers.length ? 1 : 0) + (node.type === "group" ? liveRepeats(node.children) : 0);
  return n;
}

const report: { file: string; out: string; kind: "design" | "flat" | "failed"; repeats?: number; difference?: number | null; why?: string }[] = [];
let designs = 0, flats = 0, skipped = 0, failed = 0;

for (const f of files) {
  const rel = relative(inRoot, f);
  const stem = join(outRoot, dirname(rel), basename(f, extname(f)));
  const first = `${stem}.svg`;
  if (!force && existsSync(first) && statSync(first).mtimeMs >= statSync(f).mtimeMs) {
    skipped++;
    continue;
  }
  mkdirSync(dirname(first), { recursive: true });

  const bytes = /\.ai$/i.test(f) ? new Uint8Array(readFileSync(f)) : null;
  const native = (board: number): AiImportResult | string => {
    if (!bytes) return "not an Illustrator file";
    try {
      return importAiFile(bytes, { artboard: board });
    } catch (e) {
      return (e as Error).message;
    }
  };
  const one = native(0);
  const boards = typeof one === "string" ? 1 : Math.max(1, one.artboards.length);

  for (let b = 0; b < boards; b++) {
    const out = b === 0 ? first : `${stem} - artboard ${b + 1}.svg`;
    const label = b === 0 ? rel : `${rel} (artboard ${b + 1})`;
    const flat = join(tmp, "flat.svg");
    rmSync(flat, { force: true });
    const flatError = flatPage(f, b + 1, flat);
    if (!flatError) thinFile(flat); // pdftocairo's sampled gradients are most of the size, and can be too much to draw
    const r = b === 0 ? one : native(b);

    let keep = false;
    let photosDropped = false;
    let diff: number | null = null;
    let why = typeof r === "string" ? r : "";
    if (typeof r !== "string") {
      const doc: Doc = { version: 2, name: basename(out, ".svg"), monads: [], width: Math.round(r.width), height: Math.round(r.height), background: r.background, children: r.nodes };
      const candidate = join(tmp, "native.svg");
      writeFileSync(candidate, embedDoc(exportSvg(doc, { animated: false, background: true }), doc));
      const notes = Object.keys(r.unsupported);
      if (r.stats.paths === 0) why = "nothing readable on this artboard";
      else if (flatError) keep = true; // no picture to check against: the design is all there is
      else if (canCompare) {
        diff = difference(candidate, flat);
        keep = diff !== null && diff <= CLOSE_ENOUGH;
        if (!keep && r.unsupported.image) {
          // Photos placed for tracing are left out of a design. Check the drawing against the picture without them.
          const bare = join(tmp, "flat-no-photos.svg");
          writeFileSync(bare, readFileSync(flat, "utf8").replace(/<image\b[^>]*>(\s*<\/image>)?/g, ""));
          const d2 = difference(candidate, bare);
          if (d2 !== null && d2 <= CLOSE_ENOUGH) {
            keep = true;
            diff = d2;
            photosDropped = true;
          } else if (d2 !== null && (diff === null || d2 < diff)) diff = d2;
        }
        if (!keep) why = `${diff === null ? "could not be drawn for checking" : `differs from the picture by ${(diff * 100).toFixed(1)}%`}${notes.length ? ` (has ${notes.join(", ")})` : ""}`;
      } else {
        keep = notes.length === 0;
        if (!keep) why = `has ${notes.join(", ")}`;
      }
      if (keep) {
        writeFileSync(out, readFileSync(candidate));
        designs++;
        const live = liveRepeats(r.nodes);
        report.push({ file: label, out: relative(outRoot, out), kind: "design", repeats: live, difference: diff, ...(photosDropped ? { why: "placed photos left out" } : {}) });
        console.log(`✓ ${label}: design${live ? `, ${live} live repeat${live === 1 ? "" : "s"}` : ""}${photosDropped ? ", placed photos left out" : ""}`);
        continue;
      }
    }
    if (!flatError) {
      writeFileSync(out, readFileSync(flat));
      flats++;
      report.push({ file: label, out: relative(outRoot, out), kind: "flat", difference: diff, why });
      console.log(`– ${label}: flat picture (${why})`);
    } else {
      failed++;
      report.push({ file: label, out: "", kind: "failed", why: `${why}; ${flatError}` });
      console.log(`✗ ${label}: ${why}; ${flatError}`);
    }
  }
}
rmSync(tmp, { recursive: true, force: true });
if (report.length) writeFileSync(join(outRoot, "_conversion.json"), JSON.stringify(report, null, 1));
console.log(`\n${designs} editable designs, ${flats} flat pictures, ${skipped} already up to date, ${failed} failed. SVGs are in ${outRoot}`);
