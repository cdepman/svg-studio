import { describe, expect, it } from "vitest";
import { migrateV1, parseRrs, serializeDoc } from "./rrsFile";
import { newDoc } from "../model/defaults";
import type { RadialModifier } from "../model/types";

describe(".rrs files", () => {
  it("round-trips a document", () => {
    const d = newDoc("Round trip");
    expect(parseRrs(serializeDoc(d))).toEqual(d);
  });

  it("rejects unrelated JSON", () => {
    expect(() => parseRrs('{"hello":1}')).toThrow();
  });
});

describe("v1 migration", () => {
  const v1 = {
    layers: [
      {
        name: "Petals",
        center: { x: 1000, y: 1000 },
        scale: 1,
        visible: true,
        motif: { innerHtml: '<path d="M0 0 L10 0 L10 20 Z" fill="#f00"/>', anchorX: 5, anchorY: 10 },
        params: { count: 12, radiusOffset: 200, angleOffset: 0, sourceScale: 1, sourceRotation: 0, orientationMode: "radial", reversePaint: false },
        effects: { compositeSpin: { enabled: true, periodSeconds: 20, direction: "ccw" } },
      },
    ],
  };

  it("turns each layer into a group with a radial modifier", () => {
    const d = migrateV1(v1, "Old");
    expect(d.children).toHaveLength(1);
    const g = d.children[0];
    expect(g.type).toBe("group");
    const r = g.modifiers[0] as RadialModifier;
    expect(r.kind).toBe("radial");
    expect(r.count).toBe(12);
    expect(g.motion?.spin).toBeCloseTo(-18);
    // The artboard frames the ring, and the ring center moves with it.
    expect(r.center.x).toBeCloseTo(d.width / 2);
    expect(r.center.y).toBeCloseTo(d.height / 2);
  });
});
