import { describe, expect, it } from "vitest";
import { useDocStore } from "./docStore";

describe("undo with a step in progress", () => {
  it("closes the step and undoes it in one go", () => {
    const ds = useDocStore.getState();
    ds.commit((d) => ({ ...d, name: "start" }));
    ds.beginGesture();
    // A color picker scrubbing through many values.
    for (const name of ["a", "b", "c"]) useDocStore.getState().live((d) => ({ ...d, name }));
    expect(useDocStore.getState().doc.name).toBe("c");
    useDocStore.getState().undo();
    expect(useDocStore.getState().doc.name).toBe("start");
    expect(useDocStore.getState().gestureBase).toBeNull();
    useDocStore.getState().redo();
    expect(useDocStore.getState().doc.name).toBe("c");
  });
});

describe("quick repeats of one kind of change", () => {
  it("make a single undo step", () => {
    const ds = () => useDocStore.getState();
    ds().commit((d) => ({ ...d, name: "base" }));
    const before = ds().past.length;
    for (let w = 101; w <= 140; w++) ds().commit((d) => ({ ...d, width: w }), "nudge");
    expect(ds().past.length).toBe(before + 1);
    ds().undo();
    expect(ds().doc.name).toBe("base");
    expect(ds().doc.width).not.toBe(140);
  });

  it("starts a new step after an undo or a different change", () => {
    const ds = () => useDocStore.getState();
    ds().commit((d) => ({ ...d, width: 500 }), "nudge");
    const before = ds().past.length;
    ds().commit((d) => ({ ...d, height: 700 }));
    ds().commit((d) => ({ ...d, width: 501 }), "nudge");
    expect(ds().past.length).toBe(before + 2);
    ds().undo();
    ds().commit((d) => ({ ...d, width: 502 }), "nudge");
    expect(ds().past.length).toBe(before + 2);
    ds().undo();
    expect(ds().doc.width).toBe(500);
  });

  it("coalesces rapid node and monad renames into one undo step", () => {
    const ds = () => useDocStore.getState();
    ds().newDocument();
    ds().commit((d) => ({
      ...d,
      children: [{ id: "n1", type: "group", name: "Layer", visible: true, locked: false, opacity: 1, transform: [1, 0, 0, 1, 0, 0], modifiers: [], children: [] }],
      monads: [{ id: "mo1", name: "M", createdAt: 0, children: [] }],
    }));
    const before = ds().past.length;
    for (const name of ["P", "Pe", "Pet", "Petal"]) ds().updateNode("n1", (n) => ({ ...n, name }), "rename:n1");
    expect(ds().past.length).toBe(before + 1);
    const afterNode = ds().past.length;
    for (const name of ["S", "St", "Star"]) ds().renameMonad("mo1", name);
    expect(ds().past.length).toBe(afterNode + 1);
  });

  it("keeps renames of two different monads as separate undo steps", () => {
    const ds = () => useDocStore.getState();
    ds().newDocument();
    ds().commit((d) => ({
      ...d,
      monads: [
        { id: "mo1", name: "A", createdAt: 0, children: [] },
        { id: "mo2", name: "B", createdAt: 0, children: [] },
      ],
    }));
    const before = ds().past.length;
    ds().renameMonad("mo1", "Star");
    ds().renameMonad("mo2", "Leaf");
    expect(ds().past.length).toBe(before + 2);
    ds().undo();
    expect(ds().doc.monads.map((m) => m.name)).toEqual(["Star", "B"]);
  });
});
