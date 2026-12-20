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
