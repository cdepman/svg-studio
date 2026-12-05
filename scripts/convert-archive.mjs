#!/usr/bin/env node
// Batch-convert Illustrator (.ai) and PDF files to SVG so Radial Repeat Studio can open them.
// Modern .ai files are PDFs inside, so poppler's pdftocairo does the work.
//
//   brew install poppler
//   npm run convert:archive -- ~/Art/illustrator ~/Art/svg
//
// Walks the input folder recursively and mirrors its structure in the output folder.
// Files that already have an up-to-date SVG are skipped, so it is safe to rerun.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { thinFile } from "./thin-svg.mjs";

const [input, output = "converted-svg"] = process.argv.slice(2);
if (!input) {
  console.error("Usage: npm run convert:archive -- <folder with .ai files> [output folder]");
  process.exit(1);
}
const probe = spawnSync("pdftocairo", ["-v"]);
if (probe.error) {
  console.error("pdftocairo not found. Install it with: brew install poppler");
  process.exit(1);
}

const inRoot = resolve(input);
const outRoot = resolve(output);
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (/\.(ai|pdf)$/i.test(name)) files.push(p);
  }
})(inRoot);

let ok = 0, skipped = 0, failed = 0;
for (const f of files) {
  const rel = relative(inRoot, f);
  const out = join(outRoot, dirname(rel), basename(f, extname(f)) + ".svg");
  if (existsSync(out) && statSync(out).mtimeMs >= statSync(f).mtimeMs) {
    skipped++;
    continue;
  }
  mkdirSync(dirname(out), { recursive: true });
  // First page only: that is the artboard in single-artboard .ai files.
  const r = spawnSync("pdftocairo", ["-svg", "-f", "1", "-l", "1", f, out], { encoding: "utf8" });
  if (r.status === 0 && existsSync(out)) {
    thinFile(out); // pdftocairo's sampled gradients are most of the size
    ok++;
    console.log(`✓ ${rel}`);
  } else {
    failed++;
    console.log(`✗ ${rel}: ${(r.stderr || "no PDF data (saved without 'Create PDF Compatible File'?)").trim().split("\n")[0]}`);
  }
}
console.log(`\n${ok} converted, ${skipped} already up to date, ${failed} failed. SVGs are in ${outRoot}`);
