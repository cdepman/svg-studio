import { describe, expect, it } from "vitest";
import { embedDoc, extractDoc, studioSvg } from "./studioSvg";
import { importSvgText } from "./importSvg";
import { defaultStyle, newDoc, newGroup, newPath } from "../model/defaults";
import { rectPath } from "../model/pathGeom";
import type { Doc } from "../model/types";

function sample(): Doc {
  const d = newDoc("Petals ]]> & <friends>");
  const p = newPath([rectPath(0, 0, 40, 20)], defaultStyle());
  d.children = [{ ...newGroup([p], "Ring"), modifiers: [{ id: "m1", kind: "radial", enabled: true, count: 12, center: { x: 500, y: 500 }, radius: 100, angle: 0, rotateCopies: true, mirror: false, reverseOverlap: false, sweep: 1 }] }];
  return d;
}

describe("studio SVG", () => {
  it("is a normal SVG that carries the editable document", () => {
    const d = sample();
    const svg = studioSvg(d, "d123");
    const xml = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(xml.querySelector("parsererror")).toBeNull();
    expect(xml.documentElement.localName).toBe("svg");
    const back = extractDoc(svg)!;
    expect(back.id).toBe("d123");
    expect(back.doc).toEqual(d);
  });

  it("returns null for SVGs from other apps", () => {
    expect(extractDoc('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>')).toBeNull();
  });

  it("imports as plain shapes when placed (metadata is ignored)", () => {
    const r = importSvgText(studioSvg(sample()));
    expect(r.stats.raw).toBe(0);
    expect(r.stats.paths).toBeGreaterThan(0);
  });

  it("embeds after the root tag even with an XML declaration", () => {
    const out = embedDoc('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>', newDoc("x"));
    expect(out.indexOf("<metadata>")).toBeGreaterThan(out.indexOf("<svg"));
  });

  it("returns null on truncated CDATA", () => {
    const truncated = `<svg xmlns="http://www.w3.org/2000/svg"><metadata><rrs:document xmlns:rrs="https://radialrepeat.app/ns/2"><![CDATA[{"kind":"x"`;
    expect(extractDoc(truncated)).toBeNull();
  });
});
