#!/usr/bin/env node
// Shrink SVGs written by pdftocairo. It samples every Illustrator gradient into
// hundreds of <stop>s ("rgb(85.48%, 35.29%, 90.97%)"); most lie on a straight
// line between their neighbours and can go without any visible change. Also
// rewrites the percentage colors as hex. Same rule as thinStops() in the app.
//
//   node scripts/thin-svg.mjs <file-or-folder> [...]
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TOL = 3; // per channel, 0..255
const OPACITY_TOL = 0.02;

function parseColor(s) {
  let m = /^rgb\(\s*([\d.]+)%\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%\s*\)$/.exec(s);
  if (m) return [m[1], m[2], m[3]].map((v) => (parseFloat(v) / 100) * 255);
  m = /^rgb\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)$/.exec(s);
  if (m) return [m[1], m[2], m[3]].map(parseFloat);
  m = /^#([0-9a-f]{6})$/i.exec(s);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  return null;
}

const hex = (c) => "#" + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");

function thin(stops) {
  if (stops.length <= 2) return stops;
  const keep = [stops[0]];
  let anchor = 0;
  for (let i = 1; i < stops.length - 1; i++) {
    const a = stops[anchor];
    const next = stops[i + 1];
    let ok = true;
    for (let j = anchor + 1; j <= i && ok; j++) {
      const t = (stops[j].offset - a.offset) / Math.max(1e-9, next.offset - a.offset);
      for (let k = 0; k < 3; k++) if (Math.abs(a.color[k] + (next.color[k] - a.color[k]) * t - stops[j].color[k]) > TOL) ok = false;
      if (Math.abs(a.opacity + (next.opacity - a.opacity) * t - stops[j].opacity) > OPACITY_TOL) ok = false;
    }
    if (!ok) {
      keep.push(stops[i]);
      anchor = i;
    }
  }
  keep.push(stops[stops.length - 1]);
  return keep;
}

const STOP = /<stop\b([^>]*?)\/>/g;
const attr = (s, name) => new RegExp(`\\b${name}="([^"]*)"`).exec(s)?.[1];

/** Thin every run of consecutive <stop/> elements in an SVG string. */
export function thinSvg(text) {
  // A run = stops separated only by whitespace (the children of one gradient).
  return text.replace(/(?:<stop\b[^>]*?\/>\s*){3,}/g, (run) => {
    const stops = [];
    for (const m of run.matchAll(STOP)) {
      const color = parseColor(attr(m[1], "stop-color") ?? "#000000");
      const offset = parseFloat(attr(m[1], "offset") ?? "0");
      const opacity = parseFloat(attr(m[1], "stop-opacity") ?? "1");
      if (!color || !Number.isFinite(offset) || !Number.isFinite(opacity)) return run; // something unusual: leave as is
      stops.push({ offset, color, opacity });
    }
    const out = thin(stops)
      .map((s) => `<stop offset="${+s.offset.toFixed(4)}" stop-color="${hex(s.color)}"${s.opacity !== 1 ? ` stop-opacity="${+s.opacity.toFixed(3)}"` : ""}/>`)
      .join("\n");
    return out + "\n";
  });
}

export function thinFile(path) {
  const before = readFileSync(path, "utf8");
  const after = thinSvg(before);
  if (after.length < before.length) writeFileSync(path, after);
  return [before.length, after.length];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const targets = process.argv.slice(2);
  if (!targets.length) {
    console.error("Usage: node scripts/thin-svg.mjs <file-or-folder> [...]");
    process.exit(1);
  }
  let total0 = 0, total1 = 0;
  const visit = (p) => {
    if (statSync(p).isDirectory()) return readdirSync(p).forEach((n) => !n.startsWith(".") && visit(join(p, n)));
    if (!/\.svg$/i.test(p)) return;
    const [a, b] = thinFile(p);
    total0 += a;
    total1 += b;
    if (b < a) console.log(`${p}: ${(a / 1e6).toFixed(1)} MB → ${(b / 1e6).toFixed(1)} MB`);
  };
  targets.forEach(visit);
  console.log(`\nTotal ${(total0 / 1e6).toFixed(0)} MB → ${(total1 / 1e6).toFixed(0)} MB`);
}
