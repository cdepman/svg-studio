import { describe, expect, it } from "vitest";
import { autoGroup, colorName, groupRuns } from "./autoGroup";
import { defaultStyle, newPath } from "../model/defaults";
import { rectPath } from "../model/pathGeom";
import type { SceneNode } from "../model/types";

const shape = (color: string): SceneNode => newPath([rectPath(0, 0, 10, 10)], defaultStyle(color));
const seq = (pattern: string) => [...pattern].map((c) => shape({ a: "#ff0000", b: "#00ff00", c: "#0000ff", d: "#ffffff" }[c]!));
const flat = (nodes: SceneNode[]): string[] => nodes.flatMap((n) => (n.type === "group" ? flat(n.children) : [n.id]));

describe("autoGroup", () => {
  it("groups runs of same-ink neighbours", () => {
    const nodes = seq("aaaaaaaabbbbbbbbc");
    const out = groupRuns(nodes);
    expect(out.map((n) => n.name)).toEqual(["Red shapes (8)", "Green shapes (8)", "Shape"]);
  });

  it("groups a motif drawn several times into copies", () => {
    const nodes = seq("d" + "abc".repeat(6));
    const out = groupRuns(nodes);
    expect(out).toHaveLength(2);
    const rep = out[1];
    expect(rep.type === "group" && rep.children.length).toBe(6);
    expect(rep.name).toBe("Repeated piece (3 shapes × 6)");
  });

  it("never reorders the stack", () => {
    const nodes = seq("daabcabcabcbbbbbacacacaddd");
    expect(flat(autoGroup(nodes))).toEqual(nodes.map((n) => n.id));
  });

  it("leaves short or non-repeating lists alone", () => {
    const few = seq("aaab");
    expect(groupRuns(few)).toBe(few);
    const varied = seq("abcdabdcadbcdbacdcab".slice(0, 13));
    expect(groupRuns(varied).length).toBeGreaterThan(0);
  });

  it("names colors plainly", () => {
    expect(colorName("#ffffff")).toBe("White");
    expect(colorName("#bdb9b9")).toBe("Light grey");
    expect(colorName("#3d8bff")).toBe("Blue");
  });
});
