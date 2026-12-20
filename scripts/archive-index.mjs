#!/usr/bin/env node
// Build archive/_index.json for a designs repo: one entry per SVG in archive/
// with its size, artboard size and a small WebP thumbnail (as a data URL), so
// the app's Archive tab can show every piece from a single download.
//
//   brew install librsvg imagemagick
//   npm run archive:index -- ~/Developer/designs
//
// Thumbnails are cached in archive/.thumbs/ by file size + mtime, so reruns only
// render new or changed files.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join, relative, resolve } from "node:path";
import { createHash } from "node:crypto";

const repo = resolve(process.argv[2] ?? ".");
const root = join(repo, "archive");
const cacheDir = join(root, ".thumbs");
const SIZE = 240;

for (const bin of ["rsvg-convert", "magick"]) {
  if (spawnSync(bin, ["--version"]).error) {
    console.error(`${bin} not found. Install with: brew install librsvg imagemagick`);
    process.exit(1);
  }
}
if (!existsSync(root)) {
  console.error(`No archive/ folder in ${repo}`);
  process.exit(1);
}
mkdirSync(cacheDir, { recursive: true });

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name.startsWith(".") || name.startsWith("_")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.svg$/i.test(name)) files.push(p);
  }
})(root);

function artboard(path) {
  // The root tag is near the top; don't read a 50 MB file to find it.
  const fd = openSync(path, "r");
  const buf = Buffer.alloc(4000);
  const n = readSync(fd, buf, 0, buf.length, 0);
  closeSync(fd);
  const head = buf.subarray(0, n).toString("utf8");
  const tag = /<svg\b[^>]*>/.exec(head)?.[0] ?? "";
  const vb = /viewBox="([^"]+)"/.exec(tag)?.[1]?.split(/[\s,]+/).map(Number);
  if (vb?.length === 4) return { width: vb[2], height: vb[3] };
  const num = (a) => parseFloat(new RegExp(`\\b${a}="([\\d.]+)`).exec(tag)?.[1] ?? "0");
  return { width: num("width"), height: num("height") };
}

function run(cmd, args) {
  return new Promise((res) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => res({ code, err }));
  });
}

async function thumb(path) {
  const st = statSync(path);
  const key = createHash("sha1").update(`${relative(root, path)}:${st.size}:${st.mtimeMs}`).digest("hex");
  const out = join(cacheDir, `${key}.webp`);
  if (!existsSync(out)) {
    const png = join(cacheDir, `${key}.png`);
    const args = ["-u", "-w", String(SIZE), "-h", String(SIZE), "--keep-aspect-ratio", "-b", "white", "-o", png];
    let r = await run("rsvg-convert", [...args, path]);
    if (r.code !== 0) {
      // librsvg rejects lines over ~10M characters, which some converted files have.
      const split = join(cacheDir, `${key}.svg`);
      writeFileSync(split, readFileSync(path, "utf8").replace(/></g, ">\n<"));
      r = await run("rsvg-convert", [...args, split]);
      await run("rm", [split]);
    }
    if (r.code !== 0) return null;
    await run("magick", [png, "-quality", "70", out]);
    await run("rm", [png]);
    if (!existsSync(out)) return null;
  }
  return `data:image/webp;base64,${readFileSync(out).toString("base64")}`;
}

const entries = new Array(files.length);
let next = 0, done = 0;
async function worker() {
  while (next < files.length) {
    const i = next++;
    const f = files[i];
    const t = await thumb(f);
    entries[i] = { path: relative(repo, f), size: statSync(f).size, ...artboard(f), thumb: t };
    if (++done % 25 === 0) console.log(`${done}/${files.length}`);
  }
}
await Promise.all(Array.from({ length: Math.max(2, cpus().length - 1) }, worker));
entries.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
writeFileSync(join(root, "_index.json"), JSON.stringify({ kind: "radial-repeat-studio-archive", generated: new Date().toISOString(), files: entries }));
const missing = entries.filter((e) => !e.thumb).length;
console.log(`Indexed ${entries.length} files${missing ? ` (${missing} without a thumbnail)` : ""} → archive/_index.json`);
