import { describe, expect, it } from "vitest";
import { importAiData } from "./importAi";
import { aiPrivateData, looksLikeAi } from "./aiFile";
import { expandCopies } from "../model/modifiers";
import { apply } from "../model/matrix";
import type { EchoModifier, MirrorModifier, PathNode, RadialModifier, SceneNode } from "../model/types";

// Hand-written stand-ins for Illustrator's private data (CR line endings, like the real thing).
const enc = (lines: string[]) => new TextEncoder().encode(lines.join("\r") + "\r");

const HEAD = ["%!PS-Adobe-3.0", "%AI3_Cropmarks: 0 -200 200 0", "%%EndSetup"];
const LAYER = ["%AI5_BeginLayer", "1 1 1 1 0 0 1 0 79 128 255 0 50 0 Lb", "(Layer 1) Ln", "0 A", "0 Xw"];
const END = ["LB", "%AI5_EndLayer--"];
const RED = "0 1 1 0 1 0 0 Xa";
/** A 20×20 square whose top-left corner is at (x, y) on the page (y down). */
const square = (x: number, y: number) => [`${x} ${-y} m`, `${x + 20} ${-y} L`, `${x + 20} ${-y - 20} L`, `${x} ${-y - 20} L`, "f"];

const repeat = (type: string, art: string[], params: Record<string, [string, number]>, after: string[] = []) => [
  "%AI17_Begin_Content_if_version_gt:24 3",
  ` /${type} :`,
  "/Art :",
  "X=",
  ...art,
  "%_/ArtDictionary :",
  ...Object.entries(params).map(([k, [kind, v]]) => `%_${v} /${kind} (${k}) ,`),
  "%_;",
  "X+",
  `; /${type} ;`,
  "%AI17_Alternate_Content",
  "/ForeignObject :",
  "%garbage that must be skipped",
  ";",
  "%AI17_End_Versioned_Content",
  ...after,
];

const paths = (nodes: SceneNode[]): PathNode[] => nodes.flatMap((n) => (n.type === "path" ? [n] : n.type === "group" ? paths(n.children) : []));
const find = (nodes: SceneNode[], pred: (n: SceneNode) => boolean): SceneNode | undefined => {
  for (const n of nodes) {
    if (pred(n)) return n;
    const hit = n.type === "group" ? find(n.children, pred) : undefined;
    if (hit) return hit;
  }
};

describe("importAiData", () => {
  it("reads the artboard, layers, groups and colours", () => {
    const r = importAiData(enc([...HEAD, ...LAYER, "u", RED, ...square(10, 10), "0 0 1 0 0 0 1 Xa", ...square(50, 10), "U", ...END]));
    expect([r.width, r.height]).toEqual([200, 200]);
    const ps = paths(r.nodes);
    expect(ps.map((p) => p.style.fill)).toEqual([
      { kind: "solid", color: "#ff0000" },
      { kind: "solid", color: "#0000ff" },
    ]);
    // y is flipped into studio space: the first square's first point is (10, 10).
    expect(ps[0].paths[0].segs[0]).toMatchObject({ x: 10, y: 10 });
    expect(find(r.nodes, (n) => n.type === "group" && n.children.length === 2)).toBeTruthy();
    expect(r.unsupported).toEqual({});
  });

  it("keeps stroke settings that share a line", () => {
    const r = importAiData(enc([...HEAD, ...LAYER, "0 1 1 0 1 0 0 XA", "1 J 1 j 4.5 w", "10 -10 m", "50 -10 L", "S", ...END]));
    const [p] = paths(r.nodes);
    expect(p.style.strokeWidth).toBe(4.5);
    expect(p.style.lineCap).toBe("round");
    expect(p.style.lineJoin).toBe("round");
  });

  it("turns a radial repeat into a live Radial modifier", () => {
    const art = ["u", RED, ...square(90, 20), "U"];
    const params: Record<string, [string, number]> = {
      RadialRepeatNumberOfArts: ["Int", 6],
      RadialRepeatRadialCenterX: ["Real", 100],
      RadialRepeatRadialCenterY: ["Real", -100],
      RadialRepeatRotationAngle: ["Real", 0],
      RadialRepeatStartAngle: ["Real", Math.PI * 1.5],
      RadialRepeatClockwiseArc: ["Bool", 1],
      RadialRepeatReverseOverlap: ["Bool", 0],
    };
    const step = ["%_/ArtDictionary :", `%_${Math.PI / 3} /Real (Radial Repeat Step Angle Key) ,`, "%_;"];
    const r = importAiData(enc([...HEAD, ...LAYER, ...repeat("RadialRepeatObject", art, params, step), ...END]));
    expect(r.repeats).toBe(1);
    const node = find(r.nodes, (n) => n.modifiers.length > 0)!;
    const mod = node.modifiers[0] as RadialModifier;
    expect(mod.kind).toBe("radial");
    expect(mod.count).toBe(6);
    expect(mod.center).toEqual({ x: 100, y: 100 });
    expect(mod.sweep).toBe(1);
    // The art was drawn at the top; the ring starts at the bottom, so the source is turned half way round.
    const c = apply(node.transform, { x: 100, y: 30 });
    expect(c.x).toBeCloseTo(100);
    expect(c.y).toBeCloseTo(170);
    expect(paths([node])).toHaveLength(1);
  });

  it("keeps the gap in a ring with copies removed", () => {
    const params: Record<string, [string, number]> = {
      RadialRepeatNumberOfArts: ["Int", 4],
      RadialRepeatRadialCenterX: ["Real", 100],
      RadialRepeatRadialCenterY: ["Real", -100],
      RadialRepeatStartAngle: ["Real", Math.PI / 2],
    };
    const step = [`%_${Math.PI / 4} /Real (Radial Repeat Step Angle Key) ,`];
    const r = importAiData(enc([...HEAD, ...LAYER, ...repeat("RadialRepeatObject", [RED, ...square(90, 20)], params, step), ...END]));
    const mod = find(r.nodes, (n) => n.modifiers.length > 0)!.modifiers[0] as RadialModifier;
    expect(mod.count).toBe(4);
    expect(mod.sweep).toBeCloseTo((3 * 45) / 360);
  });

  it("turns a mirror repeat into a Mirror modifier", () => {
    const params: Record<string, [string, number]> = {
      SymmetryAxisCenterX: ["Real", 100],
      SymmetryAxisCenterY: ["Real", -100],
      SymmetryRepeatAxisRotationAngle: ["Real", Math.PI / 2],
    };
    const r = importAiData(enc([...HEAD, ...LAYER, ...repeat("SymmetryRepeatObject", [RED, ...square(40, 40)], params), ...END]));
    const node = find(r.nodes, (n) => n.modifiers.length > 0)!;
    const mod = node.modifiers[0] as MirrorModifier;
    expect(mod.kind).toBe("mirror");
    expect(mod.origin).toEqual({ x: 100, y: 100 });
    expect(mod.angle).toBeCloseTo(90);
    // Reflected across the vertical line x = 100.
    const copies = expandCopies(node.modifiers, { x: 40, y: 40, w: 20, h: 20 });
    expect(copies).toHaveLength(2);
    expect(apply(copies[1].m, { x: 40, y: 40 }).x).toBeCloseTo(160);
  });

  it("turns a grid repeat into steps across and down", () => {
    const params: Record<string, [string, number]> = {
      GridRepeatNumberOfColumns: ["Int", 3],
      GridRepeatNumberOfRows: ["Int", 2],
      GridRepeatHorizontalSpacing: ["Real", 5],
      GridRepeatVerticalSpacing: ["Real", 10],
    };
    const r = importAiData(enc([...HEAD, ...LAYER, ...repeat("GridRepeatObject", [RED, ...square(10, 10)], params), ...END]));
    const node = find(r.nodes, (n) => n.modifiers.length > 0)!;
    const [across, down] = node.modifiers as EchoModifier[];
    expect([across.count, across.dx, across.dy]).toEqual([3, 25, 0]);
    expect([down.count, down.dx, down.dy]).toEqual([2, 0, 30]);
    expect(expandCopies(node.modifiers, { x: 10, y: 10, w: 20, h: 20 })).toHaveLength(6);
  });

  it("hides what Illustrator had hidden and counts what it cannot read", () => {
    const r = importAiData(enc([...HEAD, ...LAYER, "1 Xw", RED, ...square(10, 10), "0 Xw", ...square(50, 10), "%AI5_BeginRaster", "%AI5_EndRaster", ...END]));
    expect(paths(r.nodes).map((p) => p.visible)).toEqual([false, true]);
    expect(r.unsupported).toEqual({ image: 1 });
  });

  it("picks the artboard asked for and leaves the others' art out", () => {
    const board = (l: number, t: number, name: string) => [
      `%_${l} ${t} /RealPointRelToROrigin`,
      "%_ (PositionPoint1) ,",
      `%_${l + 100} ${t - 100} /RealPointRelToROrigin`,
      "%_ (PositionPoint2) ,",
      `%_(${name}) /UnicodeString (Name) ,`,
    ];
    const text = ["%!PS-Adobe-3.0", "%AI3_Cropmarks: 0 -100 100 0", ...board(0, 0, "One"), ...board(300, 0, "Two"), "%%EndSetup", ...LAYER, RED, ...square(10, 10), ...square(310, 10), ...END];
    const one = importAiData(enc(text));
    const two = importAiData(enc(text), { artboard: 1 });
    expect(one.artboards).toHaveLength(2);
    expect(paths(one.nodes)).toHaveLength(1);
    expect(paths(two.nodes)).toHaveLength(1);
    expect(paths(two.nodes)[0].paths[0].segs[0]).toMatchObject({ x: 10, y: 10 });
    expect([two.width, two.height]).toEqual([100, 100]);
  });
});

describe("aiFile", () => {
  it("tells Illustrator files from plain PDFs and refuses ones it cannot read", () => {
    const pdf = new TextEncoder().encode("%PDF-1.6\n1 0 obj\n<< /Type /Catalog >>\nendobj\n");
    expect(looksLikeAi(pdf)).toBe(false);
    expect(looksLikeAi(new TextEncoder().encode("%PDF-1.6\n1 0 obj\n<< /AIPrivateData1 9 0 R >>\nendobj\n"))).toBe(true);
    expect(looksLikeAi(new TextEncoder().encode("<svg/>"))).toBe(false);
    expect(aiPrivateData(pdf)).toBeNull();
  });
});

